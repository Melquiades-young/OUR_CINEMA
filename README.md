# OUR CINEMA

A private, invite-only film club for up to around 50 friends. Next.js + Supabase + TMDB-ready data model.

## Current first-version scope

- Private shared-password entry with nickname
- Supabase anonymous identity (no email registration)
- Persistent browser session
- Shared film library with poster-wall and table views
- Manual film creation
- Dark/light theme toggle
- Database schema prepared for ratings, watch history, votes, screenings and comments

The initial UI implements the film archive and entry flow. Voting, calendar, review/discussion screens and TMDB search are represented in the database model and are intended as the next implementation pass; do not treat those screens as already implemented.

## 1. Requirements

- Node.js 20+
- A Supabase project
- A Vercel account (or another Next.js host)
- Optional TMDB API key for the next TMDB-search integration

## 2. Supabase setup

1. Create a project at https://supabase.com.
2. In Authentication -> Providers, enable **Anonymous Sign-Ins**.
3. Open SQL Editor and run `supabase/schema.sql`.
4. In Project Settings -> API, copy the Project URL, anon/public key and service_role key.
5. Keep the service_role key private. It must only exist in server-side environment variables.

## 3. Local setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Fill `.env.local`:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CLUB_PASSWORD` — the shared password friends use
- `ADMIN_SETUP_SECRET` — reserved for the admin password-management endpoint in the next pass

Open http://localhost:3000.

## 4. Deploy to Vercel

1. Push this folder to a private GitHub repository.
2. Import the repository in Vercel.
3. Add the same environment variables in Vercel Project Settings -> Environment Variables.
4. Deploy.
5. Share the HTTPS URL and club password with friends.

## 5. Security notes — read before inviting friends

- Enable Supabase Anonymous Sign-Ins.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` in a `NEXT_PUBLIC_` variable.
- Use a long random shared password and share it privately.
- The current shared password is checked server-side against `CLUB_PASSWORD`.
- The current implementation creates a Supabase anonymous identity and stores its nickname in `members`.
- For a production launch, add rate limiting to `/api/enter`, admin password rotation, nickname-change flow, member deactivation, and a secure admin bootstrap process.
- Because browser storage can be cleared, anonymous identity recovery is not equivalent to a permanent email account. If a member clears site data or changes browser/device, they may appear as a new member.
- The first version's API uses the service role for server-side reads/writes after validating the anonymous user. Keep these routes narrow and validate every future endpoint.
- Do not use this project for sensitive personal information.

## 6. TMDB attribution

When TMDB metadata and images are integrated, comply with TMDB's current API terms and attribution requirements. Non-commercial use may be available subject to their terms and approval. Review https://www.themoviedb.org/documentation/api/terms-of-use before launch.

## 7. Suggested next development milestones

1. TMDB title search and metadata import; duplicate detection by `tmdb_id`.
2. Film detail page with member-specific ratings, short reviews and spoiler-tagged comments.
3. Voting creation, options, closing time and vote tally.
4. Screening calendar and individual watch records.
5. Annual and personal statistics.
6. Admin dashboard: rotate shared password, deactivate members, moderate content and export data.
7. Rate limiting and stronger server-side session handling.

## License

Private project starter. Review dependencies and service terms before public or commercial use.
