# Whysper — CMMC 2.0 control mapping

This document maps Whysper features to CMMC 2.0 Level 2 control families. It is a vendor-agnostic mapping — Whysper *enables* compliance but never *guarantees* it; control inheritance requires your organization to also enforce policy, training, and supporting processes.

References: CMMC Model v2.0, NIST SP 800-171 Rev. 2.

## AC — Access Control

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| AC.L2-3.1.1 | Limit system access to authorized users | Workspace-scoped users; role-based permissions in `roles.permissions` JSONB; channel ACLs                  |
| AC.L2-3.1.2 | Limit access to permitted transactions | Per-action permission strings (`channel.create.private`, `audit.view`, `ediscovery.run`, …)                |
| AC.L2-3.1.3 | Control flow of CUI                   | Classification labels per channel + per message; AI ceiling refuses CUI/ITAR; DLP rules flag CUI markers   |
| AC.L2-3.1.5 | Least privilege                       | Built-in roles seed minimal permissions; `member` cannot run eDiscovery or view audit                      |
| AC.L2-3.1.6 | Use non-privileged accounts for non-priv tasks | All actions require a non-admin role unless explicitly perm-gated                              |
| AC.L2-3.1.7 | Prevent non-privileged users from executing privileged functions | Routes call `requirePerm(...)`; denial events recorded to audit       |
| AC.L2-3.1.20| Verify and limit external connections | All HTTP egress paths (outgoing webhooks, AI, LiveKit) are configured server-side; users cannot add        |

## AU — Audit and Accountability

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| AU.L2-3.3.1 | Create and retain audit records       | `audit_log` table; every security-relevant action writes a row; subject to retention but not legal hold    |
| AU.L2-3.3.2 | Ensure actions can be traced to users | Each row carries `actor_id`, `actor_email`, `ip`                                                           |
| AU.L2-3.3.4 | Alert on audit logging failures       | `audit()` calls `logger.error` on write failure; surface to your SIEM (Loki/ELK/Splunk)                    |
| AU.L2-3.3.8 | Protect audit info from unauthorized access | Audit endpoints require `audit.view` perm; chain hash detects tampering even with DB access          |
| AU.L2-3.3.9 | Limit management of audit logging to subset of privileged users | Only `workspace.admin` and `audit.view`-bearing roles can view audit                    |

## CM — Configuration Management

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| CM.L2-3.4.1 | Baseline configuration                | docker-compose + systemd units + env templates; the Phoenix box's running config is git-tracked            |
| CM.L2-3.4.2 | Security configuration settings       | `helmet` headers, HSTS, nginx hardening; `tsconfig` strict mode; `argon2id` baselined                      |
| CM.L2-3.4.5 | Restrict, document, approve changes   | Use git PR workflow for deployment changes; tie to your change management process                          |

## IA — Identification and Authentication

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| IA.L2-3.5.1 | Identify users and devices            | `users` table with workspace-scoped unique email and username                                              |
| IA.L2-3.5.2 | Authenticate users                    | Argon2id password hash with pepper; sessions are server-side, token hashed at rest                         |
| IA.L2-3.5.3 | Multifactor for privileged accounts   | TOTP enrollment via `/api/auth/totp/enroll`; require for admin roles via policy                            |
| IA.L2-3.5.7 | Enforce minimum password complexity   | Add a policy check in `auth.ts` before `hashPassword`; today the schema permits any string                 |
| IA.L2-3.5.10| Store and transmit only cryptographically protected passwords | Argon2id at rest; TLS in transit; never logged (pino redact list)                |

## IR — Incident Response

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| IR.L2-3.6.1 | Establish incident-handling capability | Audit log provides forensic evidence; admin can place legal hold + eDiscovery export within minutes      |
| IR.L2-3.6.2 | Track, document, and report incidents | Use a dedicated channel with elevated classification; eDiscovery output formats are SIEM-ingestible        |

## MP — Media Protection

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| MP.L2-3.8.3 | Sanitize media before disposal        | Retention worker soft-deletes; configure a follow-up hard-purge job for `deleted_at < now() - 30d`         |

## SC — System and Communications Protection

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| SC.L2-3.13.1| Monitor and protect comms at boundaries | nginx is the boundary; ufw enforces; only :80/:443 exposed                                              |
| SC.L2-3.13.8| Cryptographic protection in transit  | TLS 1.2+ via Let's Encrypt; Socket.IO upgrades over WSS                                                    |
| SC.L2-3.13.11| Employ FIPS-validated cryptography  | Node.js OpenSSL is FIPS-capable; deploy on a FIPS-enabled OS (RHEL FIPS, Ubuntu Pro FIPS) for ITAR/CUI     |
| SC.L2-3.13.16| Protect CUI at rest                 | Postgres TDE via filesystem encryption; encrypted backups (GPG) for off-site                               |

## SI — System and Information Integrity

| Control     | Title                                | Whysper support                                                                                          |
|-------------|--------------------------------------|------------------------------------------------------------------------------------------------------------|
| SI.L2-3.14.1| Identify, report, correct system flaws | unattended-upgrades on Ubuntu; container rebuild path tied to base image security advisories             |
| SI.L2-3.14.4| Update malicious code protection      | Out of scope for chat; rely on host AV + DLP. File upload scan hook is in `lib/dlp.ts`                     |
| SI.L2-3.14.7| Identify unauthorized use             | `audit_log` outcomes of `denied` + alert in your SIEM                                                      |

## Gaps you must close separately

- **Encryption at rest for CUI**: filesystem-level encryption is your responsibility. Use LUKS on the data volume, or a self-encrypting drive, before storing CUI.
- **FIPS module validation**: stock Ubuntu OpenSSL is not FIPS-validated. For CMMC L2 + CUI: Ubuntu Pro FIPS or RHEL with FIPS mode enabled.
- **Identity provider integration**: Whysper ships SAML/OIDC scaffolding (env keys) but the actual passport-saml route handler is left for your IdP-specific wiring (Okta, Azure AD, ADFS).
- **Continuous monitoring**: ship audit logs to a SIEM (Splunk, Loki, Sentinel). The MVP does not push; pull from `/api/admin/audit` on a schedule, or add a webhook output.
- **Personnel security**: clearances, training, and offboarding processes are policy, not technology.

## Companion documents to author

For each control family in scope, you'll typically need:
- A System Security Plan (SSP) entry citing Whysper's implementation
- A Plan of Action & Milestones (POA&M) entry for any gaps above
- Evidence artifacts (screenshots of admin panel, sample audit log exports, configuration files)

The Whysper admin panel's "Verify audit chain integrity" button produces SSP-quality evidence on demand.
