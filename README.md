# Qubrix Notes 2.0.0 Beta

**A modern workspace for notes, documents, and productivity.**

Qubrix Notes is a web-based productivity application designed to bring note-taking, document management, and everyday organization into one workspace.

Version 2.0.0 introduces a redesigned experience with dedicated interfaces for notes, documents, and task management.

<escape> </escape>

## Features

- **Notes** – Create and manage notes in a dedicated workspace.
- **Document Editor** – Write and edit documents using a rich-text editor powered by Quill.
- **To-Do Lists** – Organize tasks and keep track of what needs to be done.
- **Checklists** – Break down tasks into smaller, manageable items.
- **Document Management** – Create, edit, and delete documents.
- **User Authentication** – Secure account authentication with email and password.
- **Cloud Database** – Store user accounts and documents using Supabase PostgreSQL.
- **Improved UI** – Impeoved UI and UX with completely new design.

## Version 2.0.0

Qubrix Notes 2.0.0 is a major development milestone.

This release focuses on expanding Qubrix Notes beyond a simple Markdown editor into a broader productivity workspace.

### What's New

- Redesigned application interface.
- Dedicated Todo and Checklist interfaces.
- Improved document editing experience.
- Document deletion functionality.
- Updated application structure.
- Continued improvements to authentication and data management.

## Technology Stack

| Technology | Purpose |
|---|---|
| HTML | Application structure |
| CSS | Styling and layout |
| JavaScript | Frontend functionality |
| Python | Backend development |
| Flask | Web framework |
| Supabase | PostgreSQL database |
| Quill | Rich-text editing |
| Gunicorn | Production application server |

## Development

Qubrix Notes is developed using a combination of frontend and backend technologies.

The application uses Flask for its backend, with Supabase PostgreSQL for persistent data storage.

### Password reset email

Password recovery sends a time-limited link by SMTP. Configure these environment variables for the feature:

- `SMTP_HOST` and `SMTP_PORT` (defaults to `587`)
- `SMTP_USERNAME` and `SMTP_PASSWORD`
- `MAIL_FROM`

Reset links expire after 30 minutes. Set `SECRET_KEY` to a persistent secret in production so links remain valid across app restarts.

User authentication is handled using password hashing with bcrypt.

## Beta Testing

**Qubrix Notes 2.0.0 is currently in beta.**

The beta release is intended to gather feedback, identify bugs, evaluate existing functionality, and improve the overall user experience before a stable release.

Some features may be incomplete, change during development, or contain unexpected issues.

Feedback and bug reports from testers are appreciated.

## Development Team

Qubrix Notes is developed collaboratively by:

- **itsu19971223** – Lead Developer
- **123gamer911** – Development
- **ritwikms1812-spec** – QA Tester
- **uSER12157** – Development

## Roadmap

Planned improvements include:

- Folder-based document organization.
- Trash and document recovery.
- Improved document management.
- Additional language support.
- Further UI and UX improvements.
- More productivity tools.

Features and development priorities may change throughout the beta period.

## Project Information

| Item | Details |
|---|---|
| Project | Qubrix Notes |
| Version | 2.0.0 |
| Release Type | Beta |
| Platform | Web |
| Repository | `itsu19971223/Qubrix-Notes` |
| Status | Active Development |

## Disclaimer

Qubrix Notes 2.0.0 is a beta release and is not yet considered a stable production release.

Please report any bugs or unexpected behaviour encountered during testing.

---

**Qubrix Notes**  
*Organize your thoughts. Manage your work.*
