//! Phase-0 ScreenCaptureKit spike: one PNG frame for TCC / pipeline validation.

use anyhow::{Context, Result};
use std::path::Path;

/// Stable stderr token when Screen Recording is missing or capture is refused.
pub const SCREEN_RECORDING_DENIED: &str = "screen_recording_denied";

#[cfg(target_os = "macos")]
pub fn capture_png(path: &Path) -> Result<()> {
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
    let file = std::fs::File::create(path).with_context(|| format!("create {}", path.display()))?;
    let mut encoder = png::Encoder::new(
        std::io::BufWriter::new(file),
        image.width() as u32,
        image.height() as u32,
    );
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header()?;
    writer.write_image_data(&rgba)?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn capture_png(_path: &Path) -> Result<()> {
    anyhow::bail!("screen-spike is macOS-only");
}
