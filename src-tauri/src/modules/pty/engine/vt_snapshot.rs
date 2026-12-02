//! The terminal's whole state as VT bytes, for a replica to replay into a
//! fresh terminal of the same size (`docs/remote-peers.md`). Built with the
//! vendored Ghostty formatter in two passes, because its single pass emits the
//! modes before the content and the cursor before the scrolling region and
//! tabstops, which both move the cursor:
//!
//! 1. Program colour overrides (OSC 4/10/11/12) and the title (OSC 2).
//! 2. Pass one: the modes that differ from their defaults, then every row of
//!    the active screen, history included, soft wraps unwrapped so the replay
//!    wraps them again. Autowrap, insert and origin mode are forced to their
//!    defaults for the replay and restored at the end.
//! 3. Line feeds at the bottom row for the trailing blank rows the formatter
//!    leaves out, so the replica's history and active area split where the
//!    host's do.
//! 4. Pass two: cursor style, hyperlink, protection, Kitty keyboard flags,
//!    charsets, scrolling region, tabstops, keyboard mode and working
//!    directory. Its content is the cell at the top left of the active area,
//!    rewritten in place, since the formatter cannot emit state alone.
//! 5. The cursor position.

use libghostty_vt::fmt::{Format, Formatter, FormatterOptions};
use libghostty_vt::screen::Screen;
use libghostty_vt::selection::Selection;
use libghostty_vt::style::RgbColor;
use libghostty_vt::terminal::{Mode, Point, PointCoordinate};
use libghostty_vt::Terminal;
use std::io::Write;

use super::stream::Snapshot;

/// Cells the trailing-blank scan may read before it gives up and assumes the
/// screen ends on text.
const MAX_SCAN_CELLS: usize = 4_000_000;
const REPLAY_MODES: &[u8] = b"\x1b[?6l\x1b[?7h\x1b[4l";
const MAX_TITLE_BYTES: usize = 1024;

fn failed(error: libghostty_vt::Error) -> String {
    format!("terminal snapshot failed: {error}")
}

pub fn take(term: &Terminal<'_, '_>) -> Result<Snapshot, String> {
    let cols = term.cols().map_err(failed)?;
    let rows = term.rows().map_err(failed)?;
    let alt = term.active_screen().map_err(failed)? != Screen::Primary;
    let mut vt = Vec::new();
    colors(term, &mut vt)?;
    title(term, &mut vt)?;

    let content = format(
        term,
        FormatterOptions::new()
            .with_format(Format::Vt)
            .with_unwrap(true)
            .with_trim(false)
            .with_modes(true),
    )?;
    let (modes, body) = split_modes(&content);
    vt.extend_from_slice(modes);
    vt.extend_from_slice(REPLAY_MODES);
    vt.extend_from_slice(body);

    let total = term.total_rows().map_err(failed)?;
    let content_rows = last_text_row(term, cols, total)?.map_or(0, |row| row + 1);
    let replayed = content_rows.max(usize::from(rows));
    if total > replayed {
        let _ = write!(vt, "\x1b[{rows};1H");
        vt.resize(vt.len() + (total - replayed), b'\n');
    }

    let start = term
        .grid_ref(Point::Active(PointCoordinate { x: 0, y: 0 }))
        .map_err(failed)?;
    let end = term
        .grid_ref(Point::Active(PointCoordinate { x: 0, y: 0 }))
        .map_err(failed)?;
    let corner = Selection::new(start, end, false);
    let state = format(
        term,
        FormatterOptions::new()
            .with_format(Format::Vt)
            .with_unwrap(false)
            .with_trim(false)
            .with_selection(&corner)
            .with_style(true)
            .with_hyperlink(true)
            .with_protection(true)
            .with_kitty_keyboard(true)
            .with_charsets(true)
            .with_scrolling_region(true)
            .with_tabstops(true)
            .with_keyboard(true)
            .with_pwd(true),
    )?;
    vt.extend_from_slice(b"\x1b[H");
    vt.extend_from_slice(&state);

    if !term.mode(Mode::WRAPAROUND).map_err(failed)? {
        vt.extend_from_slice(b"\x1b[?7l");
    }
    if term.mode(Mode::INSERT).map_err(failed)? {
        vt.extend_from_slice(b"\x1b[4h");
    }
    let x = term.cursor_x().map_err(failed)?;
    let y = term.cursor_y().map_err(failed)?;
    let _ = write!(vt, "\x1b[{};{}H", u32::from(y) + 1, u32::from(x) + 1);
    // Setting origin mode homes the cursor; programs in it position before
    // they print.
    if term.mode(Mode::ORIGIN).map_err(failed)? {
        vt.extend_from_slice(b"\x1b[?6h");
    }
    Ok(Snapshot {
        cols,
        rows,
        alt,
        vt,
    })
}

fn format(term: &Terminal<'_, '_>, options: FormatterOptions<'_, '_>) -> Result<Vec<u8>, String> {
    let mut formatter = Formatter::new(term, options).map_err(failed)?;
    let bytes = formatter.format_alloc(None).map_err(failed)?;
    Ok(bytes.to_vec())
}

/// The leading `CSI [?] n h|l` sequences of a formatter pass with modes. The
/// content after them starts with text, a newline, SGR or OSC 8, never with
/// another mode sequence.
pub fn split_modes(bytes: &[u8]) -> (&[u8], &[u8]) {
    let mut at = 0;
    loop {
        let rest = &bytes[at..];
        if !rest.starts_with(b"\x1b[") {
            break;
        }
        let mut index = 2;
        if rest.get(index) == Some(&b'?') {
            index += 1;
        }
        let digits = rest[index..]
            .iter()
            .take_while(|byte| byte.is_ascii_digit())
            .count();
        if digits == 0 {
            break;
        }
        index += digits;
        match rest.get(index) {
            Some(b'h' | b'l') => at += index + 1,
            _ => break,
        }
    }
    bytes.split_at(at)
}

/// The last row of the screen (history included) with any text: the
/// formatter drops every blank row after it.
fn last_text_row(term: &Terminal<'_, '_>, cols: u16, total: usize) -> Result<Option<usize>, String> {
    let mut budget = MAX_SCAN_CELLS;
    for y in (0..total).rev() {
        let row = u32::try_from(y).map_err(|_| "terminal history is too long")?;
        for x in 0..cols {
            if budget == 0 {
                return Ok(Some(y));
            }
            budget -= 1;
            let cell = term
                .grid_ref(Point::Screen(PointCoordinate { x, y: row }))
                .and_then(|grid| grid.cell())
                .map_err(failed)?;
            if cell.has_text().map_err(failed)? {
                return Ok(Some(y));
            }
        }
    }
    Ok(None)
}

fn rgb(out: &mut Vec<u8>, color: RgbColor) {
    let _ = write!(out, "rgb:{:02x}/{:02x}/{:02x}", color.r, color.g, color.b);
}

/// Colours a program set over the theme. The theme itself stays the
/// client's: only the entries that differ from the host's defaults travel.
fn colors(term: &Terminal<'_, '_>, out: &mut Vec<u8>) -> Result<(), String> {
    let current = term.color_palette().map_err(failed)?;
    let defaults = term.default_color_palette().map_err(failed)?;
    for (index, (color, default)) in current.0.iter().zip(defaults.0.iter()).enumerate() {
        if color != default {
            let _ = write!(out, "\x1b]4;{index};");
            rgb(out, *color);
            out.extend_from_slice(b"\x1b\\");
        }
    }
    let dynamic = [
        (10, term.fg_color(), term.default_fg_color()),
        (11, term.bg_color(), term.default_bg_color()),
        (12, term.cursor_color(), term.default_cursor_color()),
    ];
    for (code, current, default) in dynamic {
        let current = current.map_err(failed)?;
        if let Some(color) = current.filter(|color| Some(*color) != default.ok().flatten()) {
            let _ = write!(out, "\x1b]{code};");
            rgb(out, color);
            out.extend_from_slice(b"\x1b\\");
        }
    }
    Ok(())
}

fn title(term: &Terminal<'_, '_>, out: &mut Vec<u8>) -> Result<(), String> {
    let title = term.title().map_err(failed)?;
    let clean: String = title
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TITLE_BYTES)
        .collect();
    if !clean.is_empty() {
        out.extend_from_slice(b"\x1b]2;");
        out.extend_from_slice(clean.as_bytes());
        out.extend_from_slice(b"\x1b\\");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_modes_prefix_ends_at_the_first_content_byte() {
        let (modes, body) = split_modes(b"\x1b[?1049h\x1b[4h\x1b[?2004hhello\x1b[?25l");
        assert_eq!(modes, b"\x1b[?1049h\x1b[4h\x1b[?2004h");
        assert_eq!(body, b"hello\x1b[?25l");
        let (modes, body) = split_modes(b"\x1b[0mred");
        assert!(modes.is_empty());
        assert_eq!(body, b"\x1b[0mred");
        let (modes, body) = split_modes(b"\x1b[?h");
        assert!(modes.is_empty());
        assert_eq!(body, b"\x1b[?h");
        assert_eq!(split_modes(b""), (&b""[..], &b""[..]));
    }
}
