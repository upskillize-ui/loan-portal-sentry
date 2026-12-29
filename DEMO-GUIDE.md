# Presenter guide: 15 scenarios in the order to perform them

Site: https://loan-portal-sentry-demo-dotp.onrender.com on Render, or `http://localhost:4000` on your laptop.
Sentry: two projects, `loan-portal-frontend` and `loan-portal-backend`.
Set the environment filter to `development` on your laptop, `production` on Render.

Sentry renames and moves its menus from time to time. If Logs, Crons, Web Vitals or
User Feedback is not where this guide says, look under **Explore** or **Insights**,
or use Sentry's search.

## Before you start

1. Open the site, click **Back office**, then **Settings**, then **Restore sample data**.
   Click **OK** in the confirmation box and wait for "Sample data restored."
2. Click **Open the customer site** (bottom left) to return to the home page.
3. Open Sentry in a second browser window, on the **Issues** page.
4. Rehearsing? Open `/?replay=off` once so rehearsals do not use your 50 monthly
   replays. Before the real session, open `/?replay=on`.

Follow the steps in order. Three of them depend on earlier ones:

- **Step 3** and **Step 14** only work after **Step 2**.
- **Step 9** is started, left open while you do Steps 10 to 13, then finished.
- **Step 15** is last because it makes the site hang for a few seconds.

Sentry usually shows an issue within 10 to 30 seconds. Refresh the Issues page.

---

## Part 1: customer site

### Step 1. Double payment

1. Click **My loans**, then **View schedule** on Personal Loan.
2. Click **Pay instalment 4**. Leave "Linked bank account" selected.
3. **Double-click** the **Pay ₹9,461.46** button.

- **On the site:** "EMI paid", as if nothing went wrong.
- **In Sentry (backend):** `DuplicateDebitError: Customer charged 2 times for one EMI`.
  Open it and scroll to **details**: two gateway charge references. Open the
  trace: two `POST /api/loans/:id/pay` requests overlapping in time.
- **Say:** the customer saw a success message. Only Sentry knew they were charged twice.

### Step 2. UPI payment status flips

1. Click **My loans**, then **View schedule** on Two-Wheeler Loan.
2. Click **Pay instalment 2**, choose **UPI**, click **Pay**.
3. Watch the status page for 8 seconds.

- **On the site:** Waiting, then **Paid**, then **Pending**, then stuck on
  "Authorised, awaiting confirmation".
- **In Sentry (backend):** `InvalidPaymentTransitionError`, one issue with 2 events.
  Then open **Logs** and search the payment reference shown on the page
  (starts with `upi_`) to read the events in the order they arrived.
- **Say:** the payment gateway sent its updates in the wrong order and the code trusted each one.

### Step 3. Receipt never loads, errors pile up

1. Stay on the payment status page from Step 2 and click **View receipt**.
2. Leave the page open for 30 seconds.

- **On the site:** "Preparing your receipt…" with a rising attempt number.
- **In Sentry (backend):** `TypeError: Cannot read properties of null (reading 'toISOString')`
  on `GET /api/payments/:ref/receipt`. Refresh: the **event count climbs** every few seconds.
  One issue, many events, and an alert email.
- **Say:** the page retries every 2 seconds with no limit. Sentry groups hundreds of failures into one issue.

### Step 4. Page crashes on a repaid loan

1. Click **My loans**.
2. Click **View schedule** on **Consumer Durable Loan** (marked "Fully repaid").

- **On the site:** "This page could not be shown". Type a note and click **Send to support**.
- **In Sentry (frontend):** `TypeError: Cannot read properties of null (reading 'due_date')`.
  The stack trace points at the loan page. Your note appears under **User Feedback**, attached to this error.
- **Say:** the page assumed every loan has a next instalment. A repaid loan has none.

### Step 5. "Upload complete" for a file that was not stored

1. Click **Documents**.
2. Click the sample link **12-month bank statement (6 MB)** (or choose any file over 3 MB).
3. Wait about 5 seconds.

- **On the site:** a green "Upload complete" message, but the list below says "Incomplete, upload again".
- **In Sentry:** backend `StorageTimeoutError` and frontend `DocumentIntegrityError`,
  linked by the same trace. On the frontend issue, open the **Replay** to watch the session.
- **Say:** the server gave up after 4 seconds and the page never checked the answer.

### Step 6. Profile will not save, and what Sentry does not see

1. Click the round **AV** button (top right).
2. Change the PIN code to `560 001`, with the space. Click **Save changes**.

- **On the site:** "Your details could not be saved."
- **In Sentry (backend):** `invalid input syntax for type integer: "560 001"`.
  Scroll to **profile_update**: the PAN shows `[PAN redacted]` and the Aadhaar shows
  `[Aadhaar redacted ••••0123]`.
- **Say:** the code attached the customer's whole record to the error. A scrubbing rule masked the identity numbers before they left our server.

### Step 7. EMI calculator stutters

1. Click **EMI calculator**.
2. Click three or four different points on the **Tenure** slider, then drag it slowly for 10 seconds.
3. Click **Home**, then wait a minute (Sentry sends the measurements when you leave the page).

- **On the site:** each click or drag freezes the page for up to a second before the numbers change.
- **In Sentry:** this step creates **no issue**, so nothing new appears on the Issues page.
  Look in **Dashboards**, in the Frontend section, for **Web Vitals**. The `/calculator`
  page should show a poor **INP** (Interaction to Next Paint) score. In testing it measured
  about 900 ms; Sentry's own scale calls anything over 500 ms poor.
- **Also:** in **Explore > Traces**, open a trace for `/calculator` and look for "long animation frame" spans.
- **Say:** nothing crashed, so there is no error. Sentry still measured that the page felt slow.
- **Honest note:** Web Vitals can take a few minutes to appear, and the score becomes steadier after several visits.

### Step 8. Rate lock rejected

1. Click **Offers**. Note the rate (10.5%).
2. Click **Back office**, then **Interest rates**. Enter `11.25` and click **Save rate**.
3. Click **Open the customer site**, then **Offers**. It still shows 10.5%.
4. Click **Lock this rate for 7 days**.

- **On the site:** "This rate could not be locked."
- **In Sentry (backend):** `RateMismatchError` with tags `rate.offered 10.5` and
  `rate.current 11.25`. Open the trace of `GET /api/offers`: a `cache.get` span with `cache.hit true`.
- **Say:** the new rate was saved, but the website kept serving the old one from its cache for 10 minutes.

### Step 9. Application form silently resets (start now, finish after Step 13)

**Start it now:**

1. Click **Apply** in the top menu. Note the time.
2. Fill step 1 of the form and click **Continue**. Leave this browser tab open.

The form's session lasts 2 minutes and is never renewed. Steps 10 to 13 take longer
than that, which is what makes this scenario work.

**Check the clock before you finish this step.** If you return to the Apply tab less
than 2 minutes after opening it, the application is simply accepted and nothing is
sent to Sentry. If in doubt, talk for another half minute first.

---

## Part 2: back office (in a new browser tab)

Open a **new tab**, go to the site and click **Back office**. Keep the Apply tab open.

### Step 10. Loan marked disbursed, money never sent

1. Click **Disbursements**.
2. On the **₹18,00,000 Home Loan** row click **Disburse**.

- **On the site:** "The transfer did not go through", yet the row now says **Disbursed**.
- **In Sentry (backend):** `BankTransferError: Bank transfer failed (422 LIMIT_EXCEEDED)`.
  Open the trace: `UPDATE loans` and `COMMIT` succeed, then the bank call fails.
- **Say:** the code recorded success before the money moved, and sent ₹18 lakh by a channel capped at ₹5 lakh.
- **Compare:** the ₹92,000 loan on the same page disburses correctly.

### Step 11. One bad row blocks the whole queue

1. Click **Bulk approval**.
2. Click **Download this week's batch (CSV)**. The first row has no bank details.
3. Click **Upload the approved batch** and choose the file you downloaded.
4. Watch the queue for 15 seconds.

- **On the site:** job 1 says "Failing, will retry" with a rising attempt count. Jobs 2 to 5 stay "Queued".
- **In Sentry (backend):** `TypeError: Cannot read properties of null (reading 'ifsc')` in
  `worker disbursements`. Every event has the same `job.id` tag and a rising `job.attempt`.
  The trace links the upload request to the worker.
- **Finish:** click **Remove from queue** on job 1. Within 10 seconds jobs 2 to 5 turn "Disbursed".
- **Say:** four good customers waited because of one bad record ahead of them.

### Step 12. Slow loan book

1. Click **Loan book**. Reload the page 3 or 4 times.

- **On the site:** it works, just slower than it should be. The load time is shown top right.
- **In Sentry (backend):** an **N+1 Query** issue on `GET /api/backoffice/loans`.
  Open a trace for that request: about 500 near-identical database spans.
- **Say:** nobody wrote a bug report for this. Sentry found the pattern by itself.
- **Honest note:** Sentry raises N+1 issues on its own schedule; it can take a few minutes and several page loads.

### Step 13. Search breaks on an apostrophe

1. Click **Customers**.
2. Search for `Sharma`. It works.
3. Search for `D'Souza`.

- **On the site:** "The search failed."
- **In Sentry (backend):** `syntax error at or near "Souza"`. The trace shows the broken SQL.
- **Say:** the search text was pasted straight into the database query. This is the same flaw attackers use for SQL injection.

---

## Part 3: finishing

### Step 9, continued. Submit the application

1. Go back to the **Apply** tab. More than 2 minutes should have passed.
2. Click **Continue** through steps 2 and 3 (tick the confirmation box), then click **Submit application**.

- **On the site:** no message. You are back on step 1 with an empty form.
- **In Sentry (frontend):** `ApiError: POST /api/applications failed with 401 (SESSION_EXPIRED)`.
  Open the **Replay** and the **Breadcrumbs** to see every click before the reset.
- **Say:** the customer got no error at all, so they would never report this. Sentry recorded it anyway.

### Step 14. Day-end stops halfway

1. In the back-office tab, click **Day-end**, then **Run day-end**.

- **On the site:** step 1 Done, step 2 **Failed**, steps 3 and 4 **Not run**.
- **In Sentry:** **Crons > day-end-processing** shows a failed check-in.
  Issues (backend): `DayEndError: Day-end stopped at step 2 of 4`.
- **Say:** the half-finished UPI payment from Step 2 broke tonight's batch job. Late fees and reminders did not run.
- **Optional, after Step 15:** Settings > Restore sample data, then run day-end again. All four steps finish and the monitor turns healthy.

### Step 15. Whole site hangs after impatient clicks

1. Go to the customer site and click **Eligibility**.
2. Click **Check eligibility** 6 to 8 times, a second apart. Nothing appears to happen.
3. Straight away click **My loans**.

- **On the site:** My loans hangs for about 8 seconds, then "Your loans could not be loaded".
  After about 12 seconds the site recovers.
- **In Sentry (backend):** `DbPoolTimeoutError: Database connection pool exhausted`
  on `GET /api/loans`, a page that has nothing to do with eligibility. Open the trace of
  `POST /api/eligibility`: one 12-second call to the credit bureau.
- **Say:** each check held a database connection while waiting for a slow partner. Five clicks used them all.
- **Honest note:** the stall lasts about 12 seconds, which is too short for an uptime monitor to flag.

---

## Resetting

**Back office > Settings > Restore sample data** puts every loan, payment, document,
rate and queue entry back to the start. Use it between rehearsals.
