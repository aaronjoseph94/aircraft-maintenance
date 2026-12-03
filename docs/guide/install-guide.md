# Setting up your install

Your install is your own copy of the maintenance-records app, running on accounts your organization owns. This guide takes you from no accounts to a working install, in order. Your vendor does the deploys; you open the accounts, make the setup code and claim the install.

Every name below is a placeholder. Where you see `example.com`, use your own domain; where you see `<...>`, use your own value. Provider screens change from time to time, so the guide names the screens to look for rather than every click.

## 0. Before you start

You need:

- a domain you control, such as `example.com`, and an email address at it;
- a payment card for each provider: Convex, Cloudflare and Resend;
- a password manager;
- about two hours, spread over a few days while DNS records and your vendor's steps complete.

You own every account. Your vendor holds only what it needs to deploy: a Convex deploy key, a Cloudflare token and, if they run your backups, an R2 token.

Your vendor never receives your Resend key, your setup code or your password. Nobody from your vendor will ask for them. If someone does, do not send them, and tell your vendor.

## 1. Convex

Convex stores your records.

1. Create an account at [Convex](https://dashboard.convex.dev), a team for your organization, and a project in it. Use the project's **Production** deployment.
2. Choose the plan your vendor names: `<the Convex plan your vendor names>`. It sets which backups Convex keeps.
3. In the Production deployment's settings, under **URL & Deploy Key**:
   - copy the **Deployment URL**, `https://<name>.convex.cloud`;
   - generate a **production deploy key** (it starts with `prod:`). It is a secret: it can change everything in the deployment. Keep it in your password manager until step 7.
4. Invite a second person from your organization to the team, so that two named people can reach the dashboard if one is away.

## 2. Cloudflare

Cloudflare serves the app at your address.

1. Create an account at [Cloudflare](https://dash.cloudflare.com) and add your domain, `example.com`. Follow Cloudflare's steps to point your domain's name servers at Cloudflare, and wait until it shows the domain as active.
2. Create an API token from the **Edit Cloudflare Workers** template, with its account and zone resources limited to your account and `example.com`. It is a secret: keep it in your password manager until step 7.
3. Copy your **Account ID**, under **Workers & Pages**, **Account Details**.

## 3. Resend

Resend sends the app's alert emails from your own domain.

1. Create an account at [Resend](https://resend.com) and add your sending domain: `example.com`, or a subdomain such as `mail.example.com`.
2. Add the DNS records Resend shows to your domain at Cloudflare, and wait until Resend shows the domain as **Verified**.
3. Create an API key with **sending access**. Keep it in your password manager for [step 11](#11-getting-started). Do not send it to your vendor: you enter it in the app yourself.

## 4. Cloudflare R2

Off-site backups go to an R2 bucket. Your vendor tells you whether you need one yet, and exactly what to send. If they ask:

1. In Cloudflare, under **R2**, create the bucket `<install>-backups`.
2. Create an R2 API token with object read and write on that bucket only. Cloudflare shows its **access key ID** and **secret access key** once: keep both in your password manager until step 7. The secret access key is a secret.

## 5. Your address

Choose the address your people will use, such as `records.example.com`. It must be on the domain you added to Cloudflare in step 2. Do not add a DNS record for it yourself: the first deploy creates it. Choose carefully: devices keep their data per address, so changing it later means every device starts again.

You can also name a security contact, an email address or web page at your organization where people report a security problem. Your install lists your vendor's contact first, since only the vendor can fix the software.

## 6. Make your setup code

The setup code lets you, and only you, create your install's first administrator.

Open the setup-code page your vendor gives you: on the vendor's site at `<address of the setup-code page>`, or as the file `setup-code.html` they send you. It works opened from your own computer, with no connection, and nothing leaves the page.

To check the page first, save it to your computer, then compare the saved file's SHA-256 with this value:

```
b67f09dd7d1163d960f32b8932494eaec2f35c98bffd696a2c7f84c0185fd58b
```

- macOS or Linux: `shasum -a 256 setup-code.html`
- Windows: `certutil -hashfile setup-code.html SHA256`

Then disconnect from the internet and open the saved file in a private browser window.

1. Choose **Make a setup code**.
2. Save the **code** in your password manager. Once you leave or reload the page, it cannot show the code again. Never send it, or any part of it, to anyone, your vendor included.
3. Copy the **fingerprint**, which starts with `sc1.`. It is what you send in step 7. On its own it cannot set up your install.

## 7. Hand over to your vendor

Send these values to your vendor through `<the secure channel your vendor names>`, never by email, chat, a shared document or a support ticket:

| Value                                            | Example                                  | From   |
| ------------------------------------------------ | ---------------------------------------- | ------ |
| Convex production deploy key                     | `prod:<...>`                             | Step 1 |
| Convex deployment address                        | `https://<name>.convex.cloud`            | Step 1 |
| Cloudflare API token                             | `<token>`                                | Step 2 |
| Cloudflare account ID                            | `<account id>`                           | Step 2 |
| Your address                                     | `records.example.com`                    | Step 5 |
| Security contact (optional)                      | `mailto:security@example.com`            | Step 5 |
| Setup-code fingerprint                           | `sc1.<...>`                              | Step 6 |
| R2 bucket name, if asked                         | `<install>-backups`                      | Step 4 |
| R2 access key ID and secret access key, if asked | `<access key id>`, `<secret access key>` | Step 4 |

Your vendor keeps them in a deployment environment set aside for your install, which only the vendor's main branch can deploy to. Once your vendor confirms they are stored, delete them from the channel.

## 8. First-time setup

Your vendor runs this step. It readies your Convex deployment and opens setup with your fingerprint for 7 days. It, and the first deploy, refuse your install until the wording about error reports in your privacy notice has been approved; your vendor tells you if that holds your install up.

When it has run, your vendor tells you "Setup is open until `<date and time, UTC>`". You claim the install in step 10, before then.

## 9. First deploy

Your vendor runs this step too. Once it is done, `https://records.example.com` answers, and its sign-in screen offers **Set up this install**.

## 10. Claim your install

1. Go to `https://records.example.com/setup`. Enter your code only at your own address, never anywhere else.
2. Enter the **setup code**, your name, your email address, and a password of 15 to 128 characters that is not a common one. Confirm the password.
3. Choose **Create administrator**.

You are signed in as your install's first system administrator. Setup closes for good: from now on, you create everyone else's accounts in the app.

## 11. Getting started

Your overview now shows **Getting started**: what your install still needs, in order, each with a link to where it is done. Each step is checked from your install's records every time the list opens, so it shows as done only once the work is saved.

**Organization details.** In Settings → Organization → Details, save your organization's name and a contact: an email address or phone number. The app shows the name, and alert emails come from it.

**Records time zone.** In Settings → Organization → Records time zone, check the time zone your records' dates are kept in. If it is right, choose **Keep this time zone**; otherwise change it. Changes apply from then on; nothing recorded is re-dated.

**Email sending.** In Settings → System → Email sending, choose **Update…** and enter the Resend key from [step 3](#3-resend) and a sender address at your verified domain. The app sends a test email to you before it saves anything; the step is done once that test is accepted.

**Privacy notice and terms of use.** In Settings → Organization → Privacy and terms, have your lawyer complete the shipped outlines and publish both. **Fill in organization details** fills in what you saved under Details. Your vendor's section on error reports is added under your privacy notice, and cannot be edited.

**First Flight Program.** Under Flight Programs, add your first Flight Program: a division of your organization that keeps its own aircraft and people. It comes with a default set of permission groups.

**People and permission groups.** Under Administration, create accounts for your people and give each the permission groups they need in a Flight Program. You can add yourself to one too.

**First aircraft.** Under Aircraft, choose **Set up an aircraft** and work through it until the aircraft has no setup gaps. The step judges the Flight Program you have open.

**Off-site backups.** Nothing to do here: your vendor runs the backups. The step shows as waiting until the first off-site copy arrives.

When you no longer need the list, choose **Hide**. It hides the list for every administrator; Settings → Organization → Getting started shows it again.

## 12. If something goes wrong

- **The code is lost, or setup closed before you claimed.** Go back to [step 6](#6-make-your-setup-code), make a new code and send your vendor its fingerprint. Once they open setup with it, the old code stops working.
- **"This install is already set up. Sign in." and nobody at your organization claimed it.** Do not use the install, and contact your vendor at once. They help you start again on a fresh Convex deployment, with a new code.
- **"That setup code was not accepted."** Check the code in your password manager and enter it again. Spaces, dashes and letter case do not matter.
- **"Too many attempts with this setup code."** Wait for the next hour. If it keeps happening although nobody at your organization typed a wrong code, someone else knows part of your code: make a new one.
- **The test email is refused.** Read the reason Email sending shows. Most often the sending domain is not verified in Resend yet, or the key lacks sending access.
- **Your address does not answer.** Check that your domain is active in Cloudflare, and that no DNS record of your own uses your install's address.

## Worksheet

Keep this list in your password manager while you work, with the secrets in separate entries.

| What                                             | Your value                     |
| ------------------------------------------------ | ------------------------------ |
| Domain                                           | `example.com`                  |
| Convex deployment address                        | `https://<name>.convex.cloud`  |
| Convex production deploy key                     | Password manager only          |
| Cloudflare account ID                            | `<account id>`                 |
| Cloudflare API token                             | Password manager only          |
| Resend sending domain                            | `mail.example.com`             |
| Resend API key                                   | Password manager only; step 11 |
| R2 bucket, if asked                              | `<install>-backups`            |
| R2 access key ID and secret access key, if asked | Password manager only          |
| Your address                                     | `records.example.com`          |
| Security contact                                 | `mailto:security@example.com`  |
| Setup code                                       | Password manager only; step 10 |
| Setup-code fingerprint                           | `sc1.<...>`                    |
