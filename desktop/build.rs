fn main() {
    for name in ["DALEPLAY_CHROME_ID", "DALEPLAY_EDGE_ID"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    println!("cargo:rerun-if-changed=../connector");
    println!("cargo:rerun-if-changed=../scripts/connector.cjs");
    println!("cargo:rerun-if-changed=examples/native_preview.rs");
    println!("cargo:rerun-if-changed=src/preview_pipe.rs");
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    assert!(std::process::Command::new("node")
        .arg("../scripts/connector.cjs")
        .arg(out.join("connector"))
        .status()
        .unwrap()
        .success());
    assert!(std::process::Command::new("node")
        .arg("../scripts/connector.cjs")
        .arg(out.join("connector-firefox"))
        .arg("firefox")
        .status()
        .unwrap()
        .success());
    {
        let target = std::env::var("TARGET").unwrap();
        let mut rustc = std::process::Command::new(std::env::var_os("RUSTC").unwrap());
        rustc.args([
            "--edition=2021",
            "--target",
            &target,
            "-O",
            "-C",
            "strip=symbols",
            "-C",
            "debug-assertions=no",
        ]);
        if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            rustc.arg(format!(
                "--remap-path-prefix={}=/build",
                home.to_string_lossy()
            ));
        }
        if target.ends_with("-windows-msvc") {
            // The helper is compiled directly, outside Tauri's static VC runtime setup.
            rustc.args(["-C", "target-feature=+crt-static"]);
        }
        if target.ends_with("-windows-gnullvm") {
            // Native Messaging starts the host outside the portable app directory.
            let linker = std::env::var("RUSTC_LINKER").unwrap_or_else(|_| "clang".into());
            let result = std::process::Command::new(linker)
                .arg("--print-file-name=libunwind.a")
                .output()
                .expect("LLVM-MinGW");
            let path = std::path::PathBuf::from(String::from_utf8(result.stdout).unwrap().trim());
            assert!(
                result.status.success() && path.is_absolute() && path.is_file(),
                "Falta libunwind.a"
            );
            let dir = path.parent().unwrap().display();
            println!("cargo:rustc-link-search=native={dir}");
            println!("cargo:rustc-link-lib=static=unwind");
            rustc
                .arg(format!("-Lnative={dir}"))
                .args(["-l", "static=unwind"]);
        }
        if let Ok(linker) = std::env::var("RUSTC_LINKER") {
            rustc.arg("-C").arg(format!("linker={linker}"));
        }
        assert!(rustc
            .arg("examples/native_preview.rs")
            .arg("-o")
            .arg(out.join("DalePlayHost.exe"))
            .status()
            .unwrap()
            .success());
    }
    println!("cargo:rerun-if-changed=../extension");
    tauri_build::build()
}
