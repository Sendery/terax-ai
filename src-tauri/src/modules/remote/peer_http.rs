//! A blocking HTTP/1.1 client for the loopback end of a `tailcat forward`:
//! one request per connection, sized or close-delimited answers only. It talks
//! to the peer's bridge, which answers with `Content-Length` and never chunks.

use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    time::Duration,
};

const MAX_HEAD_BYTES: usize = 16 * 1024;
const MAX_HEADERS: usize = 64;
/// A frame of a 1000x500 grid with graphemes stays well below this.
pub const MAX_FRAMES_BODY: usize = 64 * 1024 * 1024;
pub const MAX_JSON_BODY: usize = 4 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl HttpResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

pub struct HttpRequest<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub token: Option<&'a str>,
    pub json: Option<&'a [u8]>,
    pub read_timeout: Duration,
    pub max_body: usize,
}

pub fn localhost(port: u16) -> SocketAddr {
    SocketAddr::from((Ipv4Addr::LOCALHOST, port))
}

/// Connects to the forward's port. The stream is handed back before the
/// request is written so a caller can keep a clone and abort a long poll.
pub fn connect(port: u16, read_timeout: Duration) -> io::Result<TcpStream> {
    let stream = TcpStream::connect_timeout(&localhost(port), CONNECT_TIMEOUT)?;
    stream.set_read_timeout(Some(read_timeout))?;
    stream.set_write_timeout(Some(CONNECT_TIMEOUT))?;
    stream.set_nodelay(true)?;
    Ok(stream)
}

pub fn send(port: u16, request: &HttpRequest<'_>) -> io::Result<HttpResponse> {
    let stream = connect(port, request.read_timeout)?;
    exchange(stream, port, request)
}

pub fn exchange<S: Read + Write>(
    mut stream: S,
    port: u16,
    request: &HttpRequest<'_>,
) -> io::Result<HttpResponse> {
    stream.write_all(&encode_request(port, request)?)?;
    stream.flush()?;
    read_response(&mut BufReader::new(stream), request.method, request.max_body)
}

fn header_safe(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

pub fn encode_request(port: u16, request: &HttpRequest<'_>) -> io::Result<Vec<u8>> {
    if !request.path.starts_with('/') || !request.path.bytes().all(|b| (0x21..=0x7e).contains(&b))
    {
        return Err(invalid("invalid request path"));
    }
    let mut head = format!(
        "{} {} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nAccept: */*\r\n",
        request.method, request.path
    );
    if let Some(token) = request.token {
        if !header_safe(token) {
            return Err(invalid("invalid token"));
        }
        head.push_str("Authorization: Bearer ");
        head.push_str(token);
        head.push_str("\r\n");
    }
    let body = request.json.unwrap_or_default();
    if request.json.is_some() {
        head.push_str("Content-Type: application/json\r\n");
    }
    if request.json.is_some() || request.method == "POST" {
        head.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    head.push_str("\r\n");
    let mut bytes = head.into_bytes();
    bytes.extend_from_slice(body);
    Ok(bytes)
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.to_string())
}

fn read_line<R: BufRead>(reader: &mut R, budget: &mut usize) -> io::Result<String> {
    let mut line = Vec::new();
    let read = reader
        .by_ref()
        .take(*budget as u64 + 1)
        .read_until(b'\n', &mut line)?;
    if read == 0 {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "the peer closed the connection",
        ));
    }
    if read > *budget || !line.ends_with(b"\n") {
        return Err(invalid("response head too large or truncated"));
    }
    *budget -= read;
    line.pop();
    if line.ends_with(b"\r") {
        line.pop();
    }
    String::from_utf8(line).map_err(|_| invalid("response head is not UTF-8"))
}

/// Reads one answer. `204`, `304`, `1xx` and answers to `HEAD` carry no body;
/// otherwise the body is `Content-Length` bytes, or everything up to the close
/// when there is no length. Chunked answers are refused: the bridge never
/// sends them.
pub fn read_response<R: BufRead>(
    reader: &mut R,
    method: &str,
    max_body: usize,
) -> io::Result<HttpResponse> {
    let mut budget = MAX_HEAD_BYTES;
    let status_line = read_line(reader, &mut budget)?;
    let mut parts = status_line.splitn(3, ' ');
    let version = parts.next().unwrap_or_default();
    if version != "HTTP/1.1" && version != "HTTP/1.0" {
        return Err(invalid("not an HTTP/1.x response"));
    }
    let status: u16 = parts
        .next()
        .filter(|code| code.len() == 3)
        .and_then(|code| code.parse().ok())
        .filter(|code| (100..=599).contains(code))
        .ok_or_else(|| invalid("invalid status code"))?;
    let mut headers = Vec::new();
    loop {
        let line = read_line(reader, &mut budget)?;
        if line.is_empty() {
            break;
        }
        if headers.len() == MAX_HEADERS {
            return Err(invalid("too many response headers"));
        }
        let (name, value) = line
            .split_once(':')
            .ok_or_else(|| invalid("malformed response header"))?;
        if name.is_empty() || name.contains(char::is_whitespace) {
            return Err(invalid("malformed response header"));
        }
        headers.push((name.to_string(), value.trim().to_string()));
    }
    let response_header = |name: &str| {
        headers
            .iter()
            .filter(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
            .collect::<Vec<_>>()
    };
    if response_header("transfer-encoding")
        .iter()
        .any(|value| !value.eq_ignore_ascii_case("identity"))
    {
        return Err(invalid("chunked responses are not supported"));
    }
    let bodiless = method == "HEAD" || status == 204 || status == 304 || status < 200;
    let lengths = response_header("content-length");
    let body = if bodiless {
        Vec::new()
    } else {
        match lengths.as_slice() {
            [] => {
                let mut body = Vec::new();
                reader.take(max_body as u64 + 1).read_to_end(&mut body)?;
                if body.len() > max_body {
                    return Err(invalid("response body too large"));
                }
                body
            }
            [length] => {
                if length.is_empty() || !length.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(invalid("invalid Content-Length"));
                }
                let length: usize = length.parse().map_err(|_| invalid("invalid Content-Length"))?;
                if length > max_body {
                    return Err(invalid("response body too large"));
                }
                let mut body = vec![0_u8; length];
                reader.read_exact(&mut body)?;
                body
            }
            _ => return Err(invalid("conflicting Content-Length headers")),
        }
    };
    Ok(HttpResponse {
        status,
        headers,
        body,
    })
}

/// The body of `/api/terminal/<session>/frames`: zero or more frames, each a
/// u32 little-endian length and that many bytes.
pub fn split_frames(body: &[u8]) -> Result<Vec<&[u8]>, String> {
    let mut frames = Vec::new();
    let mut rest = body;
    while !rest.is_empty() {
        if rest.len() < 4 {
            return Err("a frame length is truncated".to_string());
        }
        let length = u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]) as usize;
        rest = &rest[4..];
        if length == 0 || length > rest.len() {
            return Err("a frame is truncated or empty".to_string());
        }
        frames.push(&rest[..length]);
        rest = &rest[length..];
    }
    Ok(frames)
}

/// The message of a bridge error body `{ok:false, error:{code, message}}`.
pub fn error_of(body: &[u8]) -> (Option<String>, Option<String>) {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(body) else {
        return (None, None);
    };
    let error = value.get("error");
    let text = |key: &str| {
        error
            .and_then(|e| e.get(key))
            .and_then(|v| v.as_str())
            .map(|s| s.chars().take(300).collect::<String>())
            .filter(|s| !s.trim().is_empty())
    };
    let message = text("message").or_else(|| {
        error
            .and_then(|e| e.as_str())
            .map(|s| s.chars().take(300).collect())
    });
    (text("code"), message)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(raw: &[u8], method: &str) -> io::Result<HttpResponse> {
        read_response(&mut BufReader::new(raw), method, 1024)
    }

    #[test]
    fn reads_a_sized_json_answer() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}trailing";
        let response = parse(raw, "GET").expect("valid");
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"{\"ok\":true}");
        assert_eq!(response.header("content-type"), Some("application/json"));
    }

    #[test]
    fn reads_to_the_close_without_a_length() {
        let raw = b"HTTP/1.0 200 OK\r\n\r\nall of it";
        assert_eq!(parse(raw, "GET").expect("valid").body, b"all of it");
    }

    #[test]
    fn a_204_has_no_body_even_with_bytes_after_it() {
        let raw = b"HTTP/1.1 204 No Content\r\nX-Terax-Seq: 7\r\n\r\nignored";
        let response = parse(raw, "GET").expect("valid");
        assert_eq!(response.status, 204);
        assert!(response.body.is_empty());
        assert_eq!(response.header("x-terax-seq"), Some("7"));
    }

    #[test]
    fn refuses_chunked_and_oversized_or_ambiguous_answers() {
        for raw in [
            &b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n"[..],
            &b"HTTP/1.1 200 OK\r\nContent-Length: 2048\r\n\r\n"[..],
            &b"HTTP/1.1 200 OK\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab"[..],
            &b"HTTP/1.1 200 OK\r\nContent-Length: +1\r\n\r\na"[..],
            &b"HTTP/1.1 2000 OK\r\n\r\n"[..],
            &b"SSH-2.0-OpenSSH\r\n\r\n"[..],
            &b"HTTP/1.1 200 OK\r\nbroken header\r\n\r\n"[..],
            &b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nab"[..],
            &b""[..],
        ] {
            assert!(parse(raw, "GET").is_err(), "{}", String::from_utf8_lossy(raw));
        }
    }

    #[test]
    fn encodes_a_loopback_request_with_a_sized_json_body() {
        let request = HttpRequest {
            method: "POST",
            path: "/api/command",
            token: Some("abc123"),
            json: Some(b"{}"),
            read_timeout: Duration::from_secs(1),
            max_body: 10,
        };
        let text = String::from_utf8(encode_request(4242, &request).expect("valid")).expect("utf8");
        assert!(text.starts_with("POST /api/command HTTP/1.1\r\nHost: 127.0.0.1:4242\r\n"));
        assert!(text.contains("Authorization: Bearer abc123\r\n"));
        assert!(text.contains("Content-Type: application/json\r\n"));
        assert!(text.ends_with("Content-Length: 2\r\n\r\n{}"));
        let bad = HttpRequest {
            token: Some("a b"),
            ..request
        };
        assert!(encode_request(1, &bad).is_err());
    }

    #[test]
    fn splits_length_prefixed_frames() {
        let mut body = Vec::new();
        for frame in [&b"abc"[..], &b"defgh"[..]] {
            body.extend_from_slice(&(frame.len() as u32).to_le_bytes());
            body.extend_from_slice(frame);
        }
        assert_eq!(split_frames(&body).expect("valid"), vec![&b"abc"[..], &b"defgh"[..]]);
        assert!(split_frames(&[]).expect("empty").is_empty());
        assert!(split_frames(&body[..body.len() - 1]).is_err());
        assert!(split_frames(&[1, 0]).is_err());
        assert!(split_frames(&[0, 0, 0, 0]).is_err());
    }

    #[test]
    fn reads_the_bridge_error_message() {
        let body = br#"{"ok":false,"error":{"code":"read_only","message":"This device is paired as read-only"}}"#;
        assert_eq!(
            error_of(body),
            (
                Some("read_only".to_string()),
                Some("This device is paired as read-only".to_string())
            )
        );
        assert_eq!(error_of(b"not json"), (None, None));
    }

    #[test]
    fn a_round_trip_over_a_real_socket() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().expect("accept");
            let mut reader = BufReader::new(stream.try_clone().expect("clone"));
            let mut line = String::new();
            let mut head = String::new();
            while reader.read_line(&mut line).expect("read") > 2 {
                head.push_str(&line);
                line.clear();
            }
            let mut out = stream;
            let mut body = Vec::new();
            body.extend_from_slice(&3_u32.to_le_bytes());
            body.extend_from_slice(b"xyz");
            write!(
                out,
                "HTTP/1.1 200 OK\r\nX-Terax-Seq: 9\r\nContent-Length: {}\r\n\r\n",
                body.len()
            )
            .expect("head");
            out.write_all(&body).expect("body");
            head
        });
        let response = send(
            port,
            &HttpRequest {
                method: "GET",
                path: "/api/terminal/4/frames?after=0&wait=10",
                token: Some("t0k"),
                json: None,
                read_timeout: Duration::from_secs(5),
                max_body: MAX_FRAMES_BODY,
            },
        )
        .expect("response");
        let head = server.join().expect("server");
        assert!(head.starts_with("GET /api/terminal/4/frames?after=0&wait=10 HTTP/1.1\r\n"));
        assert!(!head.contains("Content-Length"));
        assert_eq!(response.header("X-Terax-Seq"), Some("9"));
        assert_eq!(split_frames(&response.body).expect("frames"), vec![&b"xyz"[..]]);
    }
}
