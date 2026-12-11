# Branded sign-in emails

Paste each file into **Supabase → Authentication → Emails** (Templates tab), with its subject:

| Supabase template | File | Subject |
|---|---|---|
| Confirm signup | `confirm-signup.html` | Welcome to NovaScan! Please confirm your email 👑 |
| Magic Link | `magic-link.html` | Your NovaScan sign-in link |
| Change Email Address | `change-email.html` | Confirm your new email for NovaScan |
| Reset Password | `reset-password.html` | Your NovaScan password reset code |

Supabase only lets you edit templates once custom SMTP is set up (Authentication → Emails → SMTP Settings).
The sender name and address are set there too. Live since 2026-12-11: "NovaScan <hello@dynamicdazzle.com>" via Resend (smtp.resend.com, port 465, user resend; the password is a Resend API key kept only in Supabase).
