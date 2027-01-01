# Connect Google Sheets and Google Forms

About 10 minutes, one time.

1. Open the Google Sheet where you want the results (or make a new one).
2. **Extensions, Apps Script.** Delete what is there. Paste all of `google-apps-script/Code.gs`. Save.
3. Go back to the Sheet and refresh the page. A **Maths Exam** menu appears.
4. **Maths Exam, 1. Set up this sheet.** Google asks for permission the first time; allow it with your own account. This makes the *Results* and *Summary* tabs.
5. On the exam website open `/admin`, **Settings, Google Sheet, Copy key**. In the Sheet choose **Maths Exam, 2. Save the secret key** and paste it.
6. Optional form: **Maths Exam, 3. Connect a Google Form.** Paste your form's edit link, or leave it empty to make a new form. Missing questions are added for you. Your form must not have other required questions.
7. In Apps Script choose **Deploy, New deployment, Web app**. *Execute as:* **Me**. *Who has access:* **Anyone**. Copy the **Web app URL**.
8. In `/admin`, **Settings, Google Sheet**, paste the URL and press **Save sheet link**.

New results arrive by themselves, normally within a minute. Results from before you connected are sent too.

"Anyone" lets the exam server reach the script. Without the secret key the script refuses everything.

## What is saved
Submission date, student name, roll number, class, section, school, start time, submission time, time taken, total marks, obtained marks, percentage, examination status, attempt status, receipt and attempt ID.

- The same result is never written twice.
- A second result for the same roll number is refused, unless a teacher chose **Allow a new attempt**. Then the old row is marked *Replaced*.

If you change `Code.gs` later, use **Deploy, Manage deployments, Edit, New version**, so the URL stays the same.
