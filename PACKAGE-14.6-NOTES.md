# OpenCord Package 14.6

- Reduced the titlebar grid row from 34px to 22px.
- Removed the extra 12px workspace top padding that was stacking with the titlebar row.
- Kept the existing Tauri window controls and drag handlers unchanged.
- No Rust source or dependency changes; Cargo.lock is preserved from the supplied project.

Validation: source-level CSS change only. Run the frontend build and Tauri app locally before deployment.
