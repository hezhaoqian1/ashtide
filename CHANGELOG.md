# 变更日志（CHANGELOG）

> 本文件由 `tools/release/changelog.ts` 基于 Git 提交历史确定性生成。

## [v0.1.0+72b46be] - 2026-12-10

- 范围：00d4db5..HEAD（提交 `72b46be`）

### 构建、发布与交付

- `72b46be` fix(release): close all 5 Round-2 audit findings & 4 P3s across boot-loader, bench-load, verify & phaser-slim VM checks (Red-Team R3 APPROVE)
- `7075fc6` feat(release): ship R3 Phaser slim entry, 4-chunk splitting, resilient FCP boot shell & Round-1 audit hardening
- `3fe92fd` fix(release): resolve 8 Round-2 deep-audit findings across verify subpath/redirects, canonical overlap, HTML5 tag/media audit, bench-load & CDP lifecycle (Red-Team R2 APPROVE)
- `e16d461` feat(release): add real-browser cold-start & throttled load benchmark CLI bench-load.ts with 32 unit tests (R3.4, Red-Team R2 APPROVE)
- `8403f07` fix(release): resolve 9 strict deep-audit findings across outDir, Chrome stderr, --json CLI, perf, srcset & ZIP/NTFS parity (Red-Team R2 APPROVE)
- `0230719` fix(release,docs): harden ZIP/HTML/checksum/build-info verification & add RELEASE/KNOWN_ISSUES docs (Red-Team R2 APPROVE)
- `08236f3` feat(release): add one-command deterministic playable packager, changelog, ZIP archiver & Chrome release:verify (R2, Red-Team R2 APPROVE)
- `eff29d4` feat(release): harden reproducible Vite build, subpath base, version metadata & build:verify (R1, Red-Team R2 APPROVE)
