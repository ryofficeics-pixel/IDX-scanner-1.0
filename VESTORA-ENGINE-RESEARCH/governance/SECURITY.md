# Security & access boundaries

- No authentication bypass, no credential use, no account creation without the owner's decision (blocked features listed in `research/UNKNOWN_AND_UNVERIFIED.md`).
- No attempts to defeat Cloudflare bot management; automation stopped at pages served normally.
- No extraction of hidden prompts, model weights, private data, or non-public endpoints. Only JSON that public pages fetch on their own was recorded (`/api/v1/pilihan/narasi`, `/api/v1/korelasi`).
- Vesta AI was not queried (login required).
- Raw captures stay outside the repository; only derived numbers needed for tests are committed.
- `engines/` performs no network I/O. `ai/tools.js` takes a caller-supplied data adapter.
