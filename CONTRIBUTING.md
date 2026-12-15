# Contributing to IUIN Core

## Engineering Standards
- **TypeScript Strictness & Hygiene**: Keep modules focused under `src/`, validate all API boundaries with `zod`, use parameterized SQL queries only, and never hardcode secrets.
- **Testing Before PR**:
  ```bash
  npm run lint
  npm test
  npm run build
  ```
- **Honest Verification**: Never mark simulated outputs or unreviewed AI claims as verified facts. Route safety-critical changes through human review gates.
