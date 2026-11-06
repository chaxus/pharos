//! Phase-0 ScreenCaptureKit spike: one PNG frame for TCC / pipeline validation.

use anyhow::{Context, Result};
use std::path::Path;

/// Stable stderr token when Screen Recording is missing or capture is refused.
pub const SCREEN_RECORDING_DENIED: &str = "screen_recording_denied";

#[derive(Debug, Clone, Copy)]
pub struct CaptureInfo {
    pub width: u32,
    pub height: u32,
}

#[cfg(target_os = "macos")]
pub fn capture_png(path: &Path) -> Result<CaptureInfo> {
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

    let width = (display.width().max(1) as u32).min(1920);
    let height = (display.height().max(1) as u32).min(1080);
    let config = SCStreamConfiguration::new()
        .with_width(width)
        .with_height(height);

    let image = SCScreenshotManager::capture_image(&filter, &config).map_err(|e| {
        eprintln!("{SCREEN_RECORDING_DENIED}");
        anyhow::anyhow!("screenshot failed: {e}")
    })?;

    let rgba = image.rgba_data().context("rgba_data")?;
    let w = image.width() as u32;
    let h = image.height() as u32;
    let file = std::fs::File::create(path).with_context(|| format!("create {}", path.display()))?;
    let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), w, h);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header()?;
    writer.write_image_data(&rgba)?;
    Ok(CaptureInfo {
        width: w,
        height: h,
    })
}

#[cfg(not(target_os = "macos"))]
pub fn capture_png(_path: &Path) -> Result<CaptureInfo> {
    anyhow::bail!("screen-spike is macOS-only");
}
