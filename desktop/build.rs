fn main() {
    println!("cargo:rerun-if-changed=../extension");
    println!("cargo:rerun-if-changed=../scripts/online.cjs");
    let result = std::process::Command::new("node")
        .args([
            "../scripts/online.cjs",
            "https://daleplay-ny15.onrender.com",
        ])
        .env("DALEPLAY_BUILD_DIR", std::env::var_os("OUT_DIR").unwrap())
        .status()
        .expect("Se necesita Node.js para preparar la extensión");
    assert!(result.success());
    tauri_build::build()
}
