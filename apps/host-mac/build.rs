fn main() {
    // screencapturekit links a Swift bridge that needs libswift_Concurrency at runtime.
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
}
