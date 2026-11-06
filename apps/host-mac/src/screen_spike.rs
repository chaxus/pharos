//! Phase-0 ScreenCaptureKit spike: one PNG frame for TCC / pipeline validation.

use anyhow::{Context, Result};
use std::path::Path;

/// Stable stderr token when Screen Recording is missing or capture is refused.
pub const SCREEN_RECORDING_DENIED: &str = "screen_recording_denied";

#[derive(Debug, Clone)]
pub struct CaptureFrame {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Debug, Clone, Copy)]
pub struct CaptureInfo {
    pub width: u32,
    pub height: u32,
}

#[cfg(target_os = "macos")]
pub fn capture_rgba() -> Result<CaptureFrame> {
    use screencapturekit::prelude::*;
    use screencapturekit::screenshot_manager::{CGImageExt, SCScreenshotManager};

    let content = SCShareableContent::get().map_err(|e| {
        eprintln!("{SCREEN_RECORDING_DENIED}");
        anyhow::anyhow!("ScreenCaptureKit shareable content failed: {e}")
    })?;

    let display = content
        .displays()
        .into_iter()
        .next()
        .ok_or_else(|| anyhow::anyhow!("no displays"))?;

    let filter = SCContentFilter::create()
        .with_display(&display)
        .with_excluding_windows(&[])
        .build()
        .map_err(|e| {
            eprintln!("{SCREEN_RECORDING_DENIED}");
            anyhow::anyhow!("content filter failed: {e}")
        })?;

    let width = (display.width().max(1) as u32).min(1280);
    let height = (display.height().max(1) as u32).min(720);
    let config = SCStreamConfiguration::new()
        .with_width(width)
        .with_height(height);

    let image = SCScreenshotManager::capture_image(&filter, &config).map_err(|e| {
        eprintln!("{SCREEN_RECORDING_DENIED}");
        anyhow::anyhow!("screenshot failed: {e}")
    })?;

    let rgba = image.rgba_data().context("rgba_data")?;
    Ok(CaptureFrame {
        width: image.width() as u32,
        height: image.height() as u32,
        rgba,
    })
}

#[cfg(target_os = "macos")]
pub fn capture_png(path: &Path) -> Result<CaptureInfo> {
    let frame = capture_rgba()?;
    let file = std::fs::File::create(path).with_context(|| format!("create {}", path.display()))?;
    let mut encoder = png::Encoder::new(
        std::io::BufWriter::new(file),
        frame.width,
        frame.height,
    );
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header()?;
    writer.write_image_data(&frame.rgba)?;
    Ok(CaptureInfo {
        width: frame.width,
        height: frame.height,
    })
}

#[cfg(not(target_os = "macos"))]
pub fn capture_rgba() -> Result<CaptureFrame> {
    anyhow::bail!("screen capture is macOS-only");
}

#[cfg(not(target_os = "macos"))]
pub fn capture_png(_path: &Path) -> Result<CaptureInfo> {
    anyhow::bail!("screen-spike is macOS-only");
}
