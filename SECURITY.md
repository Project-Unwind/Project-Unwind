<div align="center">

# 🛡️ Security Policy

### Keeping Unwind safe, private, and supportive

[![Private Reporting](https://img.shields.io/badge/Report-Privately-2F6F5E?style=for-the-badge&logo=github&logoColor=white)](#reporting-a-vulnerability)
[![Response Time](https://img.shields.io/badge/First%20Response-72%20hours-5B8C6F?style=for-the-badge)](#response-targets)
[![Safe Harbor](https://img.shields.io/badge/Safe%20Harbor-Supported-4169E1?style=for-the-badge)](#safe-harbor-intent)

</div>

<br/>

Security and privacy are core requirements of **Unwind**, a privacy-first mental wellness and self-care platform. We appreciate responsible reports from security researchers, developers, and users who help us protect the community.

This document explains which versions are supported, how to report vulnerabilities privately, what information to include, and what researchers can expect from the Unwind team.

<br/>

---

## 📦 Supported Versions

Unwind is under active development. Security updates are applied only to the latest code on the default branch and the current production deployment.

<div align="center">

| Version | Supported |
|---|:---:|
| Latest `main` branch | ✅ Yes |
| Current production deployment | ✅ Yes |
| Older commits, forks, and archived builds | ❌ No |
| Modified third-party deployments | ❌ No |

</div>

> Before reporting a problem, please verify that it is still reproducible on the latest supported version when doing so can be performed safely.

<br/>

---

## 🚨 Reporting a Vulnerability

> ⚠️ **Do not report security vulnerabilities in public GitHub issues, discussions, pull requests, social media posts, or community chats.** Public disclosure before a fix is available could place Unwind users at risk.

Use GitHub's private vulnerability reporting feature:

1. Open the Unwind repository on GitHub.
2. Select **Security**.
3. Select **Advisories**.
4. Select **Report a vulnerability**.

If private reporting is temporarily unavailable, contact a repository maintainer through their GitHub profile and request a private reporting channel. Do not include exploit details, credentials, personal data, or proof-of-concept code in a public message.

### 📝 Include the following information

- A clear description of the vulnerability
- The affected page, endpoint, component, or commit
- Reproduction steps using a test account and non-sensitive data
- The security impact and realistic attack scenario
- Relevant request and response details with credentials removed
- Screenshots, logs, or proof-of-concept code when necessary
- Suggested remediation, if known
- Whether the vulnerability may already have been exploited or disclosed

> Please remove or redact access tokens, refresh tokens, cookies, API keys, passwords, OTPs, journal content, DASS-21 results, email addresses, and other personal information before submitting a report.

<br/>

---

## ⏱️ Response Targets

Unwind is maintained by a small student development team. We will make a good-faith effort to meet the following targets:

<div align="center">

| Stage | Target |
|---|:---:|
| Acknowledge the report | Within **72 hours** |
| Initial validation and severity assessment | Within **7 days** |
| Status updates for confirmed reports | At least every **14 days** |
| 🔴 Critical vulnerability remediation | ASAP, ideally within **7 days** |
| 🟠 High-severity vulnerability remediation | Ideally within **30 days** |
| 🟡 Moderate / low-severity remediation | Based on impact and release planning |

</div>

> These are response goals rather than guaranteed service-level agreements. Complex vulnerabilities or third-party dependency issues may require additional time.

We may ask for clarification or additional evidence. Reports that cannot be reproduced may be closed, but they can be reopened if new information becomes available.

<br/>

---

## 🎯 Vulnerabilities of Particular Interest

We especially welcome reports concerning:

<table>
<tr>
<td valign="top">

**Access & Identity**
- Authentication, authorization, or session-management bypasses
- Account takeover or privilege escalation
- Broken object-level authorization in API endpoints
- Administrative access-control failures
- JWT, refresh-token, cookie, OAuth, OTP, or password-reset weaknesses

</td>
<td valign="top">

**Data Exposure**
- Exposure of journal entries, DASS-21 results, wellness records, private messages, or profile information
- Cross-user or cross-room data access
- Unsafe file uploads or access to another user's attachments
- Secrets exposed in source code, builds, logs, or responses

</td>
</tr>
<tr>
<td valign="top">

**Injection & Execution**
- SQL injection, command injection, or server-side request forgery
- Stored or reflected cross-site scripting
- Cross-site request forgery with meaningful impact

</td>
<td valign="top">

**Infrastructure & Availability**
- WebSocket or Socket.IO authorization failures
- Rate-limit bypasses affecting authentication, messaging, or resource usage
- Dependency vulnerabilities exploitable in Unwind's supported configuration

</td>
</tr>
</table>

<br/>

---

## 🚫 Generally Out of Scope

The following issues are normally not eligible unless they demonstrate a concrete security impact:

- Automated scanner output without validation or reproduction steps
- Missing headers or security best practices without an exploitable consequence
- Self-XSS requiring users to paste code into developer tools
- Clickjacking on pages that perform no sensitive action
- Rate-limit observations that do not create a meaningful availability or security risk
- Username or email enumeration without additional impact
- Logout CSRF without additional impact
- Social engineering, phishing, spam, or physical attacks
- Denial-of-service, volumetric testing, or resource-exhaustion testing
- Vulnerabilities that require a compromised device, browser, or account
- Issues affecting unsupported browsers, old commits, forks, or modified deployments
- Reports based only on outdated dependency version numbers without demonstrating reachability or exploitability
- Content-quality disagreements, AI hallucinations, or non-security product feedback

<br/>

---

## ✅ Rules for Responsible Testing

By researching Unwind, you agree to:

- Test only accounts and data that you own or have explicit permission to use
- Use the minimum number of requests needed to demonstrate the issue
- Avoid accessing, changing, downloading, retaining, or deleting another person's data
- Stop testing immediately if you encounter real user information
- Never test using genuine mental-health information or crisis disclosures
- Avoid disrupting production, degrading service, or affecting other users
- Not perform denial-of-service testing, credential stuffing, brute-force attacks, spam, or social engineering
- Not upload malware or execute code on infrastructure beyond what is strictly required to establish impact
- Not attempt to obtain persistence or move laterally within infrastructure
- Keep vulnerability details confidential until the Unwind team confirms that disclosure is safe
- Securely delete any data unintentionally collected during research
- Comply with applicable laws and the terms of the services on which Unwind depends

> If testing could affect production data or availability, **stop and request written authorization** before continuing.

<br/>

---

## 🔒 Sensitive Data and Privacy

Unwind may process information related to emotional well-being. Treat all user-generated content and wellness information as highly sensitive, including:

- Journal entries and attachments
- DASS-21 answers, scores, classifications, and reports
- Mood, sleep, energy, water, activity, and habit records
- AI companion conversations
- Community posts, room messages, and direct messages
- Account, profile, session, notification, and moderation information

> **Do not include real user data in reports.** If a small fragment is essential to demonstrate a vulnerability, redact it as much as possible and explain why it was necessary.

<br/>

---

## 🔑 Handling Exposed Credentials

If you discover an exposed secret, do not use it beyond the minimum safe validation necessary. **Report its location privately and immediately.**

Examples include:

`Database connection strings` · `JWT or cookie secrets` · `OAuth client secrets` · `Email-service credentials` · `Cloud hosting or storage credentials` · `Analytics credentials with write/admin access` · `AI provider keys` · `User access tokens, refresh tokens, cookies, OTPs, or passwords`

> Do not paste the complete secret into the report. Include only a short redacted fingerprint that allows the maintainers to identify it.

<br/>

---

## 🔁 Disclosure Process

For confirmed vulnerabilities, the Unwind team will generally:

1. **Validate** the report and assess its severity
2. **Contain** the risk, including rotating credentials or disabling affected functionality when required
3. **Develop and test** a remediation
4. **Deploy** the fix to the supported production version
5. **Coordinate disclosure** with the reporter when appropriate
6. **Publish** a GitHub Security Advisory when publication would help users or downstream maintainers

> Please allow reasonable time for remediation before public disclosure. The reporter and Unwind team should agree on a disclosure date whenever possible.

<br/>

---

## 🏅 Recognition

With the reporter's permission, Unwind may acknowledge valid contributions in a security advisory, release note, or contributor record.

> We do not currently operate a paid bug-bounty program and cannot promise financial rewards.

<br/>

---

## 🤝 Safe-Harbor Intent

The Unwind team supports good-faith security research that follows this policy. We will not intentionally pursue action against researchers for accidental, reasonable violations made while acting in good faith, provided they promptly stop, report the issue, avoid privacy violations and disruption, and cooperate with remediation.

> This statement does not authorize testing of third-party services, infrastructure, or accounts and cannot bind third parties or law-enforcement authorities.

<br/>

---
## M7 — Client Booking Security

### Authentication and Authorization

- JWT access token authentication.
- Current account eligibility checked against the database.
- Active and verified accounts required.
- Client ownership enforced in database queries.
- Non-owned booking references return HTTP 404.

### Request Integrity

- Strict Zod validation.
- Parameterized PostgreSQL queries.
- Transactional booking creation.
- Client-scoped UUID idempotency keys.
- SHA-256 normalized payload fingerprints.
- Conflicting idempotency payloads rejected.
- Server-controlled indicative pricing.
- Server-side availability validation.

### Abuse Prevention

- Pre-authentication IP rate limiting.
- Authenticated per-user read and write rate limiting.
- Maximum five active pending requests per client.
- Existing global CSRF protection.
- Conditional withdrawal and status transitions.

### Privacy

- Explicit response field selection.
- No-store response headers.
- No persistent browser storage of private booking form data.
- HTTPS-only optional external URLs.
- External venue URLs are not fetched by the backend.
- Sanitized booking route error logging.
- No medical history required for workshop booking.

### Verification Limitations

Authenticated ownership, idempotency, expiry and concurrency
integration tests remain outstanding.

No existing expert approval or provisioning controls were
disabled to facilitate testing.
<div align="center">

### 🌿 Security Is a Shared Responsibility

For general security improvements that do not involve a vulnerability, open a normal GitHub issue without including sensitive details.
For suspected vulnerabilities, always use the private reporting process above.

**Thank you for helping keep Unwind safe, private, and supportive.**

</div>
