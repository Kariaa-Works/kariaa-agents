# Himalayas

Remote job listings from [Himalayas](https://himalayas.app), through its documented public JSON API (`himalayas.app/jobs/api`). Find and read.

## Coverage

- **Stages**: `search` and `get` (`<company-slug>/<job-slug>`). Applications happen on `himalayas.app`.
- **Browse & cursor pagination**: `GET /jobs/api?limit=20` with `?cursor=` pagination when no search words are given.
- **Keyword search**: `GET /jobs/api/search?q=<query>&limit=20` when `query` is provided, plus local word and country/worldwide filtering (`locationRestrictions`).
- **Single-job lookup**: `GET /jobs/api/companies/:company/jobs/:slug` checks whether one listing is still open and returns its full description, structured salary (`min`, `max`, `currency`, `period`), seniority, categories and timezone restrictions.

## Credit & terms

- Himalayas provides its Remote Jobs API free of charge and asks that listings link back to Himalayas: every returned job carries the Himalayas job `url`, `apply_hint` with the attributed `applicationLink`, and `source:himalayas` in `tags`.

## Authentication

- None required (`HIMALAYAS_API_KEY` is optional).
- Setting `HIMALAYAS_API_KEY` (free developer key from `https://himalayas.app/signup/developer`) sends `Authorization: Bearer <key>` for higher rate limits; an invalid or revoked key returns `auth_required`.
