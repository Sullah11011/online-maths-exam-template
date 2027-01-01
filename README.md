# Grade 3 Mathematics Online Examination System

A complete online exam: registration, question timers, automatic marking, a teacher dashboard and Google Sheets results. One attempt for each roll number.

**This is a template with 10 sample questions.** When you add your own questions, keep your copy private, because `supabase/migrations/002_questions.sql` holds the answers.

| Page | Address |
| --- | --- |
| Student exam | `/` |
| Teacher dashboard | `/admin` |

## How it works

```
Student browser ──► Vercel (pages, and /api/* forwarding) ──► Supabase server function ──► PostgreSQL
                                                                        │
                                                                        └──► Google Apps Script ──► Sheet and Form
```

- **The server owns the clock.** Start times are stored in the database. Changing the computer's clock, refreshing or opening a second tab gains nothing.
- **One attempt** is enforced by a unique index on the roll number, so two devices registering together cannot both succeed. `7`, `07` and `007` count as the same student.
- **Marking happens in the database** in the same step as submitting. Answers are never sent to the browser during an exam.
- **Results reach Google Sheets through a queue.** If Google is slow or not connected, results wait safely and are sent later, once each.

### Question timer rules

- Each question has its own 3 minutes. Time is used only while that question is open.
- When it runs out, the question locks and the next question with time left opens.
- **Next** and **Back** are allowed while the other question still has time. Going back does not add time.
- The whole-exam clock (3 minutes for each question) comes first. At zero the paper is submitted, even if the browser is closed.

## Files

| Path | What it is |
| --- | --- |
| `public/index.html`, `style.css`, `script.js`, `art.js` | Student exam |
| `public/admin.html`, `admin.css`, `admin.js` | Teacher dashboard |
| `supabase/functions/exam/index.ts` | Server function (the API) |
| `supabase/migrations/` | Database: tables, questions, rules, every-minute jobs |
| `google-apps-script/Code.gs` | Google Sheet and Form receiver |
| `vercel.json` | Hosting, `/api` forwarding, security headers |
| `docs/` | Teacher, student, Google and Safe Exam Browser guides |

## Install from the beginning

1. **Supabase:** create a project. In the SQL editor run the files in `supabase/migrations/` in order. Before `004_schedule.sql`, replace `YOUR_PROJECT_REF` inside it with your project reference.
2. **Server function:** `supabase functions deploy exam --no-verify-jwt --project-ref YOUR_REF`. The function checks students and teachers itself, so Supabase's own login check is off.
3. **Hosting address:** in `vercel.json`, replace `YOUR_PROJECT_REF` with your project reference.
4. **GitHub and Vercel:** push your copy to a private repository, then import it in Vercel. No build settings or environment variables are needed.
5. **First administrator:** make a one-time code in the SQL editor, then open `/admin`:
   ```sql
   insert into setup_codes values (public._hash('CHOOSE-A-LONG-CODE'), now() + interval '1 day');
   ```
6. **Google Sheet:** follow `docs/GOOGLE-SETUP.md`.

## Environment variables

None have to be set. See `.env.example`. Supabase gives the server function its own database key, and the Google key is made by the database and shown only to a signed-in administrator.

## Limits to know about

- A website cannot lock a computer. See `docs/SAFE-EXAM-BROWSER.md`.
- A free Supabase project can be paused after a quiet period. Open the dashboard the day before an exam and check that it loads.
- Without a class list, anyone who has the link can use any roll number. Add your class list in Settings before a real exam.
