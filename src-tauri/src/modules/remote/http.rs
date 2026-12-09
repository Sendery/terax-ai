//! The small slice of HTTP/1.1 the remote bridge speaks: one bounded request
//! in, one sized response out. Chunked bodies are refused rather than parsed.

use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};

pub const MAX_HEAD_BYTES: usize = 16 * 1024;
pub const MAX_BODY_BYTES: usize = 64 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub struct Request {
    pub method: String,
    pub path: String,
    /// The target after `?`, without any fragment; empty when there is none.
    pub query: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub keep_alive: bool,
}

impl Request {
    pub fn header(&self, name: &str) -> Option<&str> {
        find_header(&self.headers, name)
    }

    /// The first `name=value` pair of the query. Values are taken as sent;
    /// the bridge only reads plain numbers from it.
    pub fn query_param(&self, name: &str) -> Option<&str> {
        self.query
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .find(|(key, _)| *key == name)
            .map(|(_, value)| value)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ParseError {
    /// The peer closed the connection between requests.
    Closed,
    Io(String),
    HeadTooLarge,
    BodyTooLarge,
    Malformed,
    Unsupported,
}

pub fn find_header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.as_str())
}

fn read_line<R: BufRead>(reader: &mut R, budget: &mut usize) -> Result<Option<String>, ParseError> {
    let mut line = Vec::new();
    let read = reader
        .by_ref()
        .take(*budget as u64 + 1)
        .read_until(b'\n', &mut line)
        .map_err(|e| ParseError::Io(e.to_string()))?;
    if read == 0 {
        return Ok(None);
    }
    if read > *budget {
        return Err(ParseError::HeadTooLarge);
    }
    if line.pop() != Some(b'\n') {
        return Err(ParseError::Malformed);
    }
    *budget -= read;
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    String::from_utf8(line)
        .map(Some)
        .map_err(|_| ParseError::Malformed)
}

fn content_length(headers: &[(String, String)], limit: usize) -> Result<usize, ParseError> {
    let mut values = headers.iter().filter(|(key, _)| key == "content-length");
    let Some((_, value)) = values.next() else {
        return Ok(0);
    };
    if values.next().is_some() || value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ParseError::Malformed);
    }
    let length = value.parse::<usize>().map_err(|_| ParseError::BodyTooLarge)?;
    if length > limit {
        return Err(ParseError::BodyTooLarge);
    }
    Ok(length)
}

#[cfg(test)]
pub fn read_request<R: BufRead>(reader: &mut R) -> Result<Request, ParseError> {
    read_request_with(reader, |_, _, _| MAX_BODY_BYTES)
}

/// Like `read_request`, with the body cap chosen from the head, so one route
/// can take a larger sized body without raising the cap for every other one.
pub fn read_request_with<R, F>(reader: &mut R, body_limit: F) -> Result<Request, ParseError>
where
    R: BufRead,
    F: FnOnce(&str, &str, &[(String, String)]) -> usize,
{
    let mut budget = MAX_HEAD_BYTES;
    let Some(request_line) = read_line(reader, &mut budget)? else {
        return Err(ParseError::Closed);
    };
    let mut parts = request_line.split(' ');
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(ParseError::Malformed);
    };
    let http11 = match version {
        "HTTP/1.1" => true,
        "HTTP/1.0" => false,
        _ => return Err(ParseError::Malformed),
    };
    if method.is_empty() || !method.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(ParseError::Malformed);
    }
    if !target.starts_with('/') || target.bytes().any(|b| b <= b' ' || b >= 0x7f) {
        return Err(ParseError::Malformed);
    }
    let without_fragment = target.split('#').next().unwrap_or(target);
    let (path, query) = without_fragment
        .split_once('?')
        .unwrap_or((without_fragment, ""));
    let (path, query) = (path.to_string(), query.to_string());

    let mut headers = Vec::new();
    loop {
        let line = read_line(reader, &mut budget)?.ok_or(ParseError::Malformed)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':').ok_or(ParseError::Malformed)?;
        if name.is_empty() || name.bytes().any(|b| b <= b' ' || b >= 0x7f) {
            return Err(ParseError::Malformed);
        }
        headers.push((name.to_ascii_lowercase(), value.trim().to_string()));
    }

    if find_header(&headers, "transfer-encoding").is_some() {
        return Err(ParseError::Unsupported);
    }
    let limit = body_limit(method, path.as_str(), headers.as_slice());
    let mut body = vec![0_u8; content_length(&headers, limit)?];
    reader
        .read_exact(&mut body)
        .map_err(|e| ParseError::Io(e.to_string()))?;

    let keep_alive = match find_header(&headers, "connection") {
        Some(value) if value.eq_ignore_ascii_case("close") => false,
        Some(value) if value.eq_ignore_ascii_case("keep-alive") => true,
        _ => http11,
    };
    Ok(Request {
        method: method.to_string(),
        path,
        query,
        headers,
        body,
        keep_alive,
    })
}

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub content_type: String,
    pub cache_control: &'static str,
    pub csp: Option<&'static str>,
    /// Further headers, such as `Content-Range` on a partial answer.
    pub extra_headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn json(status: u16, value: &Value) -> Self {
        Self {
            status,
            content_type: "application/json".to_string(),
            cache_control: "no-store",
            csp: None,
            extra_headers: Vec::new(),
            body: serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec()),
        }
    }

    pub fn error(status: u16, code: &str, message: &str) -> Self {
        Self::json(
            status,
            &json!({ "ok": false, "error": { "code": code, "message": message } }),
        )
    }

    pub fn write_to<W: Write>(&self, out: &mut W, keep_alive: bool) -> io::Result<()> {
        let mut head = format!(
            "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: {}\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: {}\r\n",
            self.status,
            reason(self.status),
            self.content_type,
            self.body.len(),
            self.cache_control,
            if keep_alive { "keep-alive" } else { "close" },
        );
        if let Some(csp) = self.csp {
            head.push_str("Content-Security-Policy: ");
            head.push_str(csp);
            head.push_str("\r\n");
        }
        for (name, value) in &self.extra_headers {
            head.push_str(name);
            head.push_str(": ");
            head.push_str(value);
            head.push_str("\r\n");
        }
        head.push_str("\r\n");
        out.write_all(head.as_bytes())?;
        out.write_all(&self.body)?;
        out.flush()
    }
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        204 => "No Content",
        206 => "Partial Content",
        304 => "Not Modified",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        410 => "Gone",
        413 => "Content Too Large",
        415 => "Unsupported Media Type",
        416 => "Range Not Satisfiable",
        421 => "Misdirected Request",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Error",
    }
}

/// What a `Range` header asks of a body of `total` bytes. Only one
/// `bytes=` range is honoured, which is all a media player sends.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum ByteRange {
    /// No range, or one in a unit or shape this server does not serve: the
    /// whole body, as RFC 9110 allows.
    Full,
    /// First and last byte, inclusive.
    Partial(u64, u64),
    Unsatisfiable,
}

pub fn parse_range(header: Option<&str>, total: u64) -> ByteRange {
    let Some(spec) = header.and_then(|value| value.trim().strip_prefix("bytes=")) else {
        return ByteRange::Full;
    };
    if spec.contains(',') {
        return ByteRange::Full;
    }
    let Some((first, last)) = spec.trim().split_once('-') else {
        return ByteRange::Full;
    };
    let number = |text: &str| -> Option<u64> {
        let text = text.trim();
        if text.is_empty() || text.len() > 19 || !text.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        text.parse().ok()
    };
    match (first.trim().is_empty(), last.trim().is_empty()) {
        (true, true) => ByteRange::Full,
        // `bytes=-N`: the last N bytes.
        (true, false) => match number(last) {
            None => ByteRange::Full,
            Some(0) => ByteRange::Unsatisfiable,
            Some(_) if total == 0 => ByteRange::Unsatisfiable,
            Some(n) => ByteRange::Partial(total.saturating_sub(n), total - 1),
        },
        (false, open_end) => {
            let Some(start) = number(first) else {
                return ByteRange::Full;
            };
            let end = if open_end {
                total.saturating_sub(1)
            } else {
                match number(last) {
                    Some(end) if end >= start => end.min(total.saturating_sub(1)),
                    _ => return ByteRange::Full,
                }
            };
            if start >= total {
                ByteRange::Unsatisfiable
            } else {
                ByteRange::Partial(start, end)
            }
        }
    }
}

/// A browser on the phone reaches the bridge as a loopback origin; a page that
/// rebinds its own name to loopback arrives with that name instead.
pub fn is_loopback_host(host: &str) -> bool {
    let name = if let Some(rest) = host.strip_prefix('[') {
        match rest.split_once(']') {
            Some((inner, tail)) if tail.is_empty() || valid_port(tail.strip_prefix(':')) => inner,
            _ => return false,
        }
    } else {
        match host.rsplit_once(':') {
            Some((name, port)) if valid_port(Some(port)) => name,
            Some(_) => return false,
            None => host,
        }
    };
    name == "127.0.0.1" || name == "::1" || name.eq_ignore_ascii_case("localhost")
}

fn valid_port(port: Option<&str>) -> bool {
    port.is_some_and(|p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufReader;

    fn parse(raw: &[u8]) -> Result<Request, ParseError> {
        read_request(&mut BufReader::new(raw))
    }

    #[test]
    fn parses_a_post_with_a_sized_body() {
        let request = parse(
            b"POST /api/command?x=1 HTTP/1.1\r\nHost: 127.0.0.1:8123\r\nContent-Length: 2\r\nAuthorization: Bearer abc\r\n\r\n{}",
        )
        .expect("valid request");

        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/api/command");
        assert_eq!(request.header("authorization"), Some("Bearer abc"));
        assert_eq!(request.body, b"{}");
        assert!(request.keep_alive);
    }

    #[test]
    fn keeps_the_query_apart_from_the_path() {
        let request = parse(
            b"GET /api/terminal/7/stream?after=12&wait=25000#frag HTTP/1.1\r\nHost: localhost\r\n\r\n",
        )
        .expect("valid request");
        assert_eq!(request.path, "/api/terminal/7/stream");
        assert_eq!(request.query, "after=12&wait=25000");
        assert_eq!(request.query_param("after"), Some("12"));
        assert_eq!(request.query_param("wait"), Some("25000"));
        assert_eq!(request.query_param("missing"), None);

        let bare = parse(b"GET /api/hello HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
        assert_eq!(bare.query, "");
        assert_eq!(bare.query_param("after"), None);
    }

    #[test]
    fn reads_two_requests_from_one_connection() {
        let mut reader = BufReader::new(
            &b"GET / HTTP/1.1\r\nHost: localhost\r\n\r\nGET /assets/a.js HTTP/1.1\r\nConnection: close\r\n\r\n"[..],
        );
        let first = read_request(&mut reader).expect("first");
        let second = read_request(&mut reader).expect("second");

        assert_eq!(first.path, "/");
        assert!(first.keep_alive);
        assert_eq!(second.path, "/assets/a.js");
        assert!(!second.keep_alive);
        assert_eq!(read_request(&mut reader), Err(ParseError::Closed));
    }

    #[test]
    fn http_1_0_closes_unless_asked_to_stay() {
        assert!(!parse(b"GET / HTTP/1.0\r\n\r\n").expect("valid").keep_alive);
        assert!(
            parse(b"GET / HTTP/1.0\r\nConnection: Keep-Alive\r\n\r\n")
                .expect("valid")
                .keep_alive
        );
    }

    #[test]
    fn refuses_chunked_bodies() {
        let err = parse(b"POST /api/pair HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n")
            .expect_err("chunked");
        assert_eq!(err, ParseError::Unsupported);
    }

    #[test]
    fn refuses_a_body_over_the_cap_without_reading_it() {
        let raw = format!(
            "POST /api/command HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
            MAX_BODY_BYTES + 1
        );
        assert_eq!(parse(raw.as_bytes()), Err(ParseError::BodyTooLarge));
    }

    #[test]
    fn a_route_may_take_a_larger_body_and_still_refuses_chunked() {
        let big = MAX_BODY_BYTES + 10;
        let mut raw = format!(
            "POST /api/upload HTTP/1.1\r\nContent-Length: {big}\r\n\r\n"
        )
        .into_bytes();
        raw.resize(raw.len() + big, b'x');
        let allow = |method: &str, path: &str, _: &[(String, String)]| {
            if method == "POST" && path == "/api/upload" {
                big
            } else {
                MAX_BODY_BYTES
            }
        };
        let request =
            read_request_with(&mut BufReader::new(&raw[..]), allow).expect("allowed");
        assert_eq!(request.body.len(), big);

        let other = format!("POST /api/command HTTP/1.1\r\nContent-Length: {big}\r\n\r\n");
        assert_eq!(
            read_request_with(&mut BufReader::new(other.as_bytes()), allow),
            Err(ParseError::BodyTooLarge)
        );
        let chunked = b"POST /api/upload HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n";
        assert_eq!(
            read_request_with(&mut BufReader::new(&chunked[..]), allow),
            Err(ParseError::Unsupported)
        );
    }

    #[test]
    fn parses_single_byte_ranges() {
        assert_eq!(parse_range(None, 100), ByteRange::Full);
        assert_eq!(parse_range(Some("bytes=0-"), 100), ByteRange::Partial(0, 99));
        assert_eq!(parse_range(Some("bytes=10-19"), 100), ByteRange::Partial(10, 19));
        assert_eq!(parse_range(Some("bytes=90-500"), 100), ByteRange::Partial(90, 99));
        assert_eq!(parse_range(Some("bytes=-10"), 100), ByteRange::Partial(90, 99));
        assert_eq!(parse_range(Some("bytes=-500"), 100), ByteRange::Partial(0, 99));
        assert_eq!(parse_range(Some(" bytes=5-5 "), 100), ByteRange::Partial(5, 5));
    }

    #[test]
    fn ranges_past_the_end_are_unsatisfiable() {
        assert_eq!(parse_range(Some("bytes=100-"), 100), ByteRange::Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=0-"), 0), ByteRange::Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=-0"), 100), ByteRange::Unsatisfiable);
    }

    #[test]
    fn odd_ranges_fall_back_to_the_whole_body() {
        for header in [
            "items=0-1",
            "bytes=",
            "bytes=-",
            "bytes=5-2",
            "bytes=a-b",
            "bytes=0-1,4-5",
            "bytes=+1-2",
            "bytes=99999999999999999999-",
        ] {
            assert_eq!(parse_range(Some(header), 100), ByteRange::Full, "{header}");
        }
    }

    #[test]
    fn writes_extra_headers() {
        let mut response = Response::json(206, &json!({}));
        response.extra_headers.push(("Content-Range", "bytes 0-1/2".to_string()));
        let mut out = Vec::new();
        response.write_to(&mut out, true).expect("write");
        let text = String::from_utf8(out).expect("utf8");
        assert!(text.starts_with("HTTP/1.1 206 Partial Content\r\n"));
        assert!(text.contains("Content-Range: bytes 0-1/2\r\n"));
    }

    #[test]
    fn refuses_ambiguous_or_signed_lengths() {
        for raw in [
            &b"POST / HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab"[..],
            &b"POST / HTTP/1.1\r\nContent-Length: +1\r\n\r\na"[..],
            &b"POST / HTTP/1.1\r\nContent-Length: \r\n\r\n"[..],
        ] {
            assert_eq!(parse(raw), Err(ParseError::Malformed));
        }
    }

    #[test]
    fn refuses_a_head_over_the_cap() {
        let mut raw = b"GET / HTTP/1.1\r\nX-Pad: ".to_vec();
        raw.extend_from_slice(&vec![b'a'; MAX_HEAD_BYTES]);
        raw.extend_from_slice(b"\r\n\r\n");
        assert_eq!(parse(&raw), Err(ParseError::HeadTooLarge));
    }

    #[test]
    fn refuses_malformed_request_lines_and_headers() {
        for raw in [
            &b"GET\r\n\r\n"[..],
            &b"GET / HTTP/2\r\n\r\n"[..],
            &b"get / HTTP/1.1\r\n\r\n"[..],
            &b"GET http://evil.test/ HTTP/1.1\r\n\r\n"[..],
            &b"GET / HTTP/1.1 extra\r\n\r\n"[..],
            &b"GET / HTTP/1.1\r\nNo colon here\r\n\r\n"[..],
            &b"GET / HTTP/1.1\r\n folded: value\r\n\r\n"[..],
            &b"GET / HTTP/1.1\r\nHost: localhost"[..],
        ] {
            assert_eq!(parse(raw), Err(ParseError::Malformed), "{raw:?}");
        }
    }

    #[test]
    fn a_truncated_body_is_an_io_error() {
        let err = parse(b"POST / HTTP/1.1\r\nContent-Length: 5\r\n\r\nab").expect_err("short");
        assert!(matches!(err, ParseError::Io(_)));
    }

    #[test]
    fn writes_a_sized_response_with_the_fixed_headers() {
        let mut out = Vec::new();
        Response::error(401, "unauthorized", "Unknown device")
            .write_to(&mut out, false)
            .expect("write");
        let text = String::from_utf8(out).expect("utf8");
        let (head, body) = text.split_once("\r\n\r\n").expect("head and body");

        assert!(head.starts_with("HTTP/1.1 401 Unauthorized\r\n"));
        assert!(head.contains("Connection: close"));
        assert!(head.contains("X-Content-Type-Options: nosniff"));
        assert!(head.contains(&format!("Content-Length: {}", body.len())));
        assert!(body.contains("\"code\":\"unauthorized\""));
    }

    #[test]
    fn accepts_only_loopback_hosts() {
        for host in ["127.0.0.1:8123", "127.0.0.1", "localhost:80", "LOCALHOST", "[::1]:9000", "[::1]"] {
            assert!(is_loopback_host(host), "{host}");
        }
        for host in [
            "evil.test",
            "evil.test:8123",
            "127.0.0.1.evil.test",
            "127.0.0.1:",
            "127.0.0.1:abc",
            "[::1]x",
            "",
        ] {
            assert!(!is_loopback_host(host), "{host}");
        }
    }
}
