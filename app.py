import importlib
import os
import smtplib
import traceback
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

try:
    psycopg = importlib.import_module("psycopg")
    dict_row = importlib.import_module("psycopg.rows").dict_row
    IntegrityError = psycopg.IntegrityError
except ModuleNotFoundError:
    psycopg = None
    dict_row = None

    class IntegrityError(Exception):
        pass

from flask import (
    Flask,
    flash,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from werkzeug.security import check_password_hash, generate_password_hash
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

app = Flask(__name__)

def get_secret_key():
    secret_key = os.environ.get("SECRET_KEY")
    if secret_key:
        return secret_key

    os.makedirs(app.instance_path, exist_ok=True)
    secret_key_path = os.path.join(app.instance_path, "secret_key")

    try:
        with open(secret_key_path, "x", encoding="ascii") as secret_key_file:
            secret_key_file.write(os.urandom(32).hex())
    except FileExistsError:
        pass

    with open(secret_key_path, "r", encoding="ascii") as secret_key_file:
        secret_key = secret_key_file.read().strip()

    if not secret_key:
        raise RuntimeError("The persisted Flask secret key is empty.")

    return secret_key

app.secret_key = get_secret_key()
app.permanent_session_lifetime = timedelta(days=30)

def password_reset_serializer():
    return URLSafeTimedSerializer(app.secret_key, salt="qubrix-password-reset")

def send_password_reset_email(recipient, reset_url):
    required = ("SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD", "MAIL_FROM")
    if any(not os.environ.get(key) for key in required):
        raise RuntimeError("Password reset email settings are not configured.")

    message = EmailMessage()
    message["Subject"] = "Reset your Qubrix Notes password"
    message["From"] = os.environ["MAIL_FROM"]
    message["To"] = recipient
    message.set_content(
        "We received a request to reset your Qubrix Notes password.\n\n"
        f"Use this link within 30 minutes: {reset_url}\n\n"
        "If you did not request this, you can ignore this email."
    )
    with smtplib.SMTP(os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", "587"))) as smtp:
        smtp.starttls()
        smtp.login(os.environ["SMTP_USERNAME"], os.environ["SMTP_PASSWORD"])
        smtp.send_message(message)

@app.template_filter("relative_time")
def relative_time(value):
    if value is None:
        return ""

    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return ""

    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)

    elapsed = datetime.now(timezone.utc) - value.astimezone(timezone.utc)
    seconds = max(0, int(elapsed.total_seconds()))

    if seconds < 60:
        return "just now"

    minutes = seconds // 60
    if minutes < 60:
        return f"{minutes} minute{'s' if minutes != 1 else ''} ago"

    hours = minutes // 60
    if hours < 24:
        return f"{hours} hour{'s' if hours != 1 else ''} ago"

    days = hours // 24
    if days < 30:
        return f"{days} day{'s' if days != 1 else ''} ago"

    months = days // 30
    if months < 12:
        return f"{months} month{'s' if months != 1 else ''} ago"

    years = months // 12
    return f"{years} year{'s' if years != 1 else ''} ago"

def normalize_database_url(url):
    # Render gives postgres:// but psycopg wants postgresql://
    if url and url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql://", 1)
    return url

def get_db_connection():
    if psycopg is None:
        raise RuntimeError(
            "The PostgreSQL driver is not installed. Install psycopg[binary]."
        )

    database_url = normalize_database_url(os.environ.get("DATABASE_URL"))

    if not database_url:
        raise RuntimeError("DATABASE_URL environment variable is not set.")

    # Render Postgres needs SSL
    if "sslmode=" not in database_url:
        separator = "&" if "?" in database_url else "?"
        database_url = f"{database_url}{separator}sslmode=require"

    return psycopg.connect(
        database_url,
        row_factory=dict_row
    )

def init_db():
    """Create tables if they don't exist. Prevents 500 on first login/signup."""
    if psycopg is None:
        return
    if not os.environ.get("DATABASE_URL"):
        return
    conn = get_db_connection()
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS public.users (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS public.documents (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
                title TEXT NOT NULL DEFAULT 'Untitled',
                content TEXT NOT NULL DEFAULT '',
                editor_mode TEXT NOT NULL DEFAULT 'markdown',
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            ALTER TABLE public.documents
                ADD COLUMN IF NOT EXISTS editor_mode TEXT NOT NULL DEFAULT 'markdown';
            CREATE TABLE IF NOT EXISTS public.document_collaborators (
                document_id BIGINT NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
                user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
                permission TEXT NOT NULL CHECK (permission IN ('view', 'edit')),
                shared_by BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (document_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS document_collaborators_user_id_idx
                ON public.document_collaborators(user_id);
            CREATE TABLE IF NOT EXISTS public.document_presence (
                document_id BIGINT NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
                user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
                cursor_start INTEGER NOT NULL DEFAULT 0,
                cursor_end INTEGER NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (document_id, user_id)
            );
            """
        )
        conn.commit()
    finally:
        conn.close()

# Run once on startup so Render doesn't 500 when tables are missing
try:
    init_db()
except Exception as e:
    # Don't crash boot, but log it so Render Logs shows it
    print(f"[init_db] failed: {e}", flush=True)

@app.errorhandler(500)
def handle_500(e):
    # Render LogsにTracebackを残す
    import traceback
    traceback.print_exc()
    return "Internal Server Error - check Render Logs", 500

def get_current_user():
    user_id = session.get("user_id")

    if user_id is None:
        return None

    conn = get_db_connection()

    try:
        user = conn.execute(
            """
            SELECT id, name, email
            FROM public.users
            WHERE id = %s
            """,
            (user_id,)
        ).fetchone()
    finally:
        conn.close()

    if user is None:
        session.clear()
        return None

    return user

def get_document_access(conn, document_id, user_id):
    return conn.execute(
        """
        SELECT d.id, d.title, d.content, d.editor_mode, d.updated_at, d.user_id,
               CASE WHEN d.user_id = %s THEN 'owner' ELSE c.permission END AS access_role
        FROM public.documents AS d
        LEFT JOIN public.document_collaborators AS c
          ON c.document_id = d.id AND c.user_id = %s
        WHERE d.id = %s AND (d.user_id = %s OR c.user_id = %s)
        """,
        (user_id, user_id, document_id, user_id, user_id),
    ).fetchone()

def is_document_owner(conn, document_id, user_id):
    row = conn.execute(
        "SELECT 1 FROM public.documents WHERE id = %s AND user_id = %s",
        (document_id, user_id),
    ).fetchone()
    return row is not None

@app.route("/")
def index():
    if get_current_user() is not None:
        return redirect(url_for("dashboard"))

    return render_template("home.html")

@app.route("/home.html")
def home_page():
    return render_template("home.html")

@app.route("/dashboard")
def dashboard():
    try:
        user = get_current_user()
        if user is None:
            return redirect(url_for("login"))

        conn = get_db_connection()
        try:
            documents = conn.execute(
                """
                SELECT d.id, d.title, d.updated_at, d.editor_mode,
                       (d.user_id = %s) AS is_owner
                FROM public.documents AS d
                LEFT JOIN public.document_collaborators AS c
                  ON c.document_id = d.id AND c.user_id = %s
                WHERE d.user_id = %s OR c.user_id = %s
                ORDER BY d.updated_at DESC, d.id DESC
                """,
                (user["id"], user["id"], user["id"], user["id"]),
            ).fetchall()
        finally:
            conn.close()

        return render_template(
            "dashboard.html", current_user=user, documents=documents
        )
    # bug under here (exposes sever trce backs to users)
    except Exception as exc:
        return f"<pre>{traceback.format_exc()}</pre>", 500


@app.route("/demo")
def demo():
    return render_template("demo.html")

@app.route("/settings")
def settings():
    user = get_current_user()
    if user is None:
        return redirect(url_for("login"))

    return render_template("settings.html", current_user=user)

@app.route("/editor")
def editor():
    user = get_current_user()

    if user is None:
        return redirect(url_for("login"))

    document_id = request.args.get("document_id", type=int)
    editor_mode = request.args.get("mode", "markdown").lower()
    if not isinstance(editor_mode, str) or editor_mode not in {"word", "markdown", "todo", "list"}:
        editor_mode = "markdown"

    conn = get_db_connection()

    can_edit = True
    is_owner = True
    try:
        if document_id is not None:
            document = get_document_access(conn, document_id, user["id"])

            if document is None:
                flash("That saved file could not be found.")
                return redirect(url_for("dashboard"))
            is_owner = document["access_role"] == "owner"
            can_edit = document["access_role"] in {"owner", "edit"}
            editor_mode = document["editor_mode"] or "markdown"

        elif request.args.get("new"):
            document = None

        else:
            document = conn.execute(
                """
                SELECT id, title, content, editor_mode, updated_at
                FROM public.documents
                WHERE user_id = %s
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """,
                (user["id"],)
            ).fetchone()
            if document:
                editor_mode = document["editor_mode"] or "markdown"
    finally:
        conn.close()

    return render_template(
        "index.html",
        current_user=user,
        document=document,
        editor_mode=editor_mode,
        can_edit=can_edit,
        is_owner=is_owner,
    )

@app.route("/documents", methods=["POST"])
def save_document():
    user = get_current_user()

    if user is None:
        return jsonify(
            message="Please log in to save documents."
        ), 401

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify(
            message="A valid document is required."
        ), 400

    title = data.get("title")
    content = data.get("content")
    document_id = data.get("id")
    editor_mode = data.get("editor_mode", "markdown")
    expected_version = data.get("updated_at")

    if not isinstance(title, str) or not isinstance(content, str):
        return jsonify(
            message="Document title and content must be text."
        ), 400

    if editor_mode not in {"word", "markdown", "todo", "list"}:
        return jsonify(message="Document editor mode is invalid."), 400
    if expected_version is not None and not isinstance(expected_version, str):
        return jsonify(message="Document version is invalid."), 400
    expected_version = expected_version or None

    title = title.strip() or "Untitled"

    if len(title) > 200:
        return jsonify(
            message="Document title must be 200 characters or fewer."
        ), 400

    conn = get_db_connection()

    try:
        if document_id is None or document_id == "":
            cursor = conn.execute(
                """
                INSERT INTO public.documents
                    (user_id, title, content, editor_mode)
                VALUES (%s, %s, %s, %s)
                RETURNING id
                """,
                (user["id"], title, content, editor_mode)
            )

            document_id = cursor.fetchone()["id"]

        else:
            if (
                isinstance(document_id, str)
                and document_id.isascii()
                and document_id.isdecimal()
            ):
                document_id = int(document_id)

            if (
                isinstance(document_id, bool)
                or not isinstance(document_id, int)
                or document_id < 1
            ):
                return jsonify(
                    message="Document ID is invalid."
                ), 400

            access = get_document_access(conn, document_id, user["id"])
            if access is None:
                return jsonify(message="Document was not found."), 404
            if access["access_role"] not in {"owner", "edit"}:
                return jsonify(message="You only have permission to view this document."), 403
            if expected_version and expected_version != access["updated_at"].isoformat():
                return jsonify(message="This note changed in another session. Reload before saving."), 409

            cursor = conn.execute(
                """
                UPDATE public.documents AS d
                SET title = %s,
                    content = %s,
                    editor_mode = %s,
                    updated_at = CURRENT_TIMESTAMP
                WHERE d.id = %s
                  AND (
                    d.user_id = %s OR EXISTS (
                      SELECT 1 FROM public.document_collaborators AS c
                      WHERE c.document_id = d.id
                        AND c.user_id = %s AND c.permission = 'edit'
                    )
                  )
                  AND (%s::timestamptz IS NULL OR d.updated_at = %s::timestamptz)
                """,
                (
                    title, content, editor_mode, document_id, user["id"], user["id"],
                    expected_version, expected_version,
                )
            )

            if cursor.rowcount == 0:
                if expected_version:
                    return jsonify(message="This note changed in another session. Reload before saving."), 409
                return jsonify(message="Document access changed. Reload and try again."), 403

        conn.commit()
        updated_at = conn.execute(
            "SELECT updated_at FROM public.documents WHERE id = %s",
            (document_id,),
        ).fetchone()["updated_at"].isoformat()

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()

    return jsonify(
        id=document_id,
        title=title,
        updated_at=updated_at,
    ), 200

@app.route("/documents", methods=["GET"])
def list_documents():
    user = get_current_user()

    if user is None:
        return jsonify(
            message="Please log in to view saved documents."
        ), 401

    conn = get_db_connection()

    try:
        documents = conn.execute(
            """
                SELECT d.id, d.title, d.updated_at, d.editor_mode,
                       (d.user_id = %s) AS is_owner,
                       CASE WHEN d.user_id = %s THEN 'owner' ELSE c.permission END AS access_role
                FROM public.documents AS d
                LEFT JOIN public.document_collaborators AS c
                  ON c.document_id = d.id AND c.user_id = %s
                WHERE d.user_id = %s OR c.user_id = %s
                ORDER BY d.updated_at DESC, d.id DESC
            """,
                (user["id"], user["id"], user["id"], user["id"], user["id"])
        ).fetchall()
    finally:
        conn.close()

    return jsonify(
        documents=[
            {
                "id": document["id"],
                "title": document["title"],
                "editor_mode": document["editor_mode"],
                "is_owner": document["is_owner"],
                "access_role": document["access_role"],
                "updated_at": document["updated_at"].isoformat() if document["updated_at"] else None
            }
            for document in documents
        ]
    )

@app.route("/documents/<int:document_id>", methods=["GET"])
def get_document(document_id):
    user = get_current_user()

    if user is None:
        return jsonify(
            message="Please log in to open saved documents."
        ), 401

    conn = get_db_connection()

    try:
        document = get_document_access(conn, document_id, user["id"])
    finally:
        conn.close()

    if document is None:
        return jsonify(
            message="Document was not found."
        ), 404

    return jsonify(
        id=document["id"],
        title=document["title"],
        content=document["content"],
        editor_mode=document["editor_mode"],
        access_role=document["access_role"],
        can_edit=document["access_role"] in {"owner", "edit"},
    )

@app.route("/documents/<int:document_id>/live", methods=["GET"])
def get_live_document(document_id):
    user = get_current_user()
    if user is None:
        return jsonify(message="Please log in to open this document."), 401

    cursor_colors = ["#e85d75", "#7c6cf2", "#159d89", "#d28b18", "#2785d1", "#bb5bc2"]
    conn = get_db_connection()
    try:
        document = get_document_access(conn, document_id, user["id"])
        if document is None:
            return jsonify(message="Document was not found."), 404

        collaborator_count = conn.execute(
            "SELECT COUNT(*) AS total FROM public.document_collaborators WHERE document_id = %s",
            (document_id,),
        ).fetchone()["total"]
        active_cursors = conn.execute(
            """
            SELECT p.user_id, u.name, p.cursor_start, p.cursor_end
            FROM public.document_presence AS p
            JOIN public.users AS u ON u.id = p.user_id
            WHERE p.document_id = %s
              AND p.user_id <> %s
              AND p.updated_at > CURRENT_TIMESTAMP - INTERVAL '20 seconds'
              AND (
                p.user_id = (SELECT owner.user_id FROM public.documents AS owner WHERE owner.id = p.document_id)
                OR EXISTS (
                  SELECT 1 FROM public.document_collaborators AS c
                  WHERE c.document_id = p.document_id AND c.user_id = p.user_id
                )
              )
            """,
            (document_id, user["id"]),
        ).fetchall()
    finally:
        conn.close()

    document_version = document["updated_at"].isoformat()
    requested_version = request.args.get("since")
    return jsonify(
        id=document["id"],
        title=document["title"],
        content=document["content"] if requested_version != document_version else None,
        editor_mode=document["editor_mode"],
        access_role=document["access_role"],
        can_edit=document["access_role"] in {"owner", "edit"},
        updated_at=document_version,
        collaborators_count=collaborator_count,
        cursors=[
            {
                "user_id": cursor["user_id"],
                "name": cursor["name"],
                "start": cursor["cursor_start"],
                "end": cursor["cursor_end"],
                "color": cursor_colors[int(cursor["user_id"]) % len(cursor_colors)],
            }
            for cursor in active_cursors
        ],
    )

@app.route("/documents/<int:document_id>/presence", methods=["POST"])
def update_document_presence(document_id):
    user = get_current_user()
    if user is None:
        return jsonify(message="Please log in to share your cursor."), 401

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(message="Cursor position is invalid."), 400
    cursor_start = data.get("start", 0)
    cursor_end = data.get("end", cursor_start)
    if (
        isinstance(cursor_start, bool)
        or not isinstance(cursor_start, int)
        or isinstance(cursor_end, bool)
        or not isinstance(cursor_end, int)
        or min(cursor_start, cursor_end) < 0
        or max(cursor_start, cursor_end) > 2_000_000
    ):
        return jsonify(message="Cursor position is invalid."), 400

    conn = get_db_connection()
    try:
        if get_document_access(conn, document_id, user["id"]) is None:
            return jsonify(message="Document was not found."), 404
        conn.execute(
            """
            INSERT INTO public.document_presence
                (document_id, user_id, cursor_start, cursor_end, updated_at)
            VALUES (%s, %s, %s, %s, CURRENT_TIMESTAMP)
            ON CONFLICT (document_id, user_id)
            DO UPDATE SET cursor_start = EXCLUDED.cursor_start,
                          cursor_end = EXCLUDED.cursor_end,
                          updated_at = CURRENT_TIMESTAMP
            """,
            (document_id, user["id"], cursor_start, cursor_end),
        )
        conn.commit()
        return jsonify(updated=True)
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.route("/documents/<int:document_id>/collaborators", methods=["GET", "POST"])
def document_collaborators(document_id):
    user = get_current_user()
    if user is None:
        return jsonify(message="Please log in to manage document sharing."), 401

    conn = get_db_connection()
    try:
        if not is_document_owner(conn, document_id, user["id"]):
            return jsonify(message="Only the document owner can manage sharing."), 403

        if request.method == "GET":
            collaborators = conn.execute(
                """
                SELECT c.user_id, u.name, u.email, c.permission, c.created_at
                FROM public.document_collaborators AS c
                JOIN public.users AS u ON u.id = c.user_id
                WHERE c.document_id = %s
                ORDER BY lower(u.email)
                """,
                (document_id,),
            ).fetchall()
            return jsonify(
                collaborators=[
                    {
                        "user_id": collaborator["user_id"],
                        "name": collaborator["name"],
                        "email": collaborator["email"],
                        "permission": collaborator["permission"],
                    }
                    for collaborator in collaborators
                ]
            )

        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(message="A valid collaborator is required."), 400
        email = data.get("email", "")
        permission = data.get("permission", "edit")
        if not isinstance(email, str) or not email.strip() or len(email) > 254:
            return jsonify(message="Enter a valid email address."), 400
        requested_email = email.strip()
        email = requested_email.lower()
        if not isinstance(permission, str) or permission not in {"view", "edit"}:
            return jsonify(message="Choose view or edit permission."), 400

        collaborator = conn.execute(
            """
            SELECT id, name, email
            FROM public.users
            WHERE lower(email) = %s
            ORDER BY (email = %s) DESC, id
            LIMIT 1
            """,
            (email, requested_email),
        ).fetchone()
        if collaborator is None:
            return jsonify(message="That email is not registered with Qubrix Notes yet."), 404
        if collaborator["id"] == user["id"]:
            return jsonify(
                message="That email belongs to the account you're signed in with. Enter the collaborator's email."
            ), 400

        conn.execute(
            """
            INSERT INTO public.document_collaborators
                (document_id, user_id, permission, shared_by)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (document_id, user_id)
            DO UPDATE SET permission = EXCLUDED.permission,
                          shared_by = EXCLUDED.shared_by
            """,
            (document_id, collaborator["id"], permission, user["id"]),
        )
        conn.commit()
        return jsonify(
            collaborator={
                "user_id": collaborator["id"],
                "name": collaborator["name"],
                "email": collaborator["email"],
                "permission": permission,
            }
        ), 201
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.route(
    "/documents/<int:document_id>/collaborators/<int:collaborator_id>",
    methods=["DELETE"],
)
def remove_document_collaborator(document_id, collaborator_id):
    user = get_current_user()
    if user is None:
        return jsonify(message="Please log in to manage document sharing."), 401

    conn = get_db_connection()
    try:
        if not is_document_owner(conn, document_id, user["id"]):
            return jsonify(message="Only the document owner can manage sharing."), 403
        result = conn.execute(
            """
            DELETE FROM public.document_collaborators
            WHERE document_id = %s AND user_id = %s
            """,
            (document_id, collaborator_id),
        )
        if result.rowcount == 0:
            return jsonify(message="Collaborator was not found."), 404
        conn.commit()
        return jsonify(removed=True)
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.route("/documents/<int:document_id>/delete", methods=["POST"])
def delete_document(document_id):
    user = get_current_user()
    if user is None:
        return redirect(url_for("login"))

    conn = get_db_connection()
    try:
        result = conn.execute(
            "DELETE FROM public.documents WHERE id = %s AND user_id = %s",
            (document_id, user["id"]),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    if result.rowcount:
        flash("File deleted.")
    else:
        flash("That file could not be found.")
    return redirect(url_for("dashboard"))

@app.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return redirect(url_for("index"))

@app.route("/account", methods=["POST"])
def update_account():
    user = get_current_user()

    if user is None:
        return redirect(url_for("login"))

    name = request.form.get("name", "").strip()
    email = request.form.get("email", "").strip().lower()
    current_password = request.form.get("current_password", "")
    new_password = request.form.get("new_password", "")

    if not name or not email:
        flash("Name and email are required.")
        return redirect(url_for("settings"))
    if len(name) > 100:
        flash("Name must be 100 characters or fewer.")
        return redirect(url_for("settings"))
    if len(email) > 254 or "@" not in email or "." not in email.rsplit("@", 1)[-1]:
        flash("Enter a valid email address.")
        return redirect(url_for("settings"))

    conn = get_db_connection()

    try:
        existing_user = conn.execute(
            """
            SELECT password_hash
            FROM public.users
            WHERE id = %s
            """,
            (session["user_id"],)
        ).fetchone()

        if existing_user is None:
            session.clear()
            return redirect(url_for("login"))

        if new_password:
            if len(new_password) < 8:
                flash("Choose a password with at least 8 characters.")
                return redirect(url_for("settings"))
            if not current_password or not check_password_hash(
                existing_user["password_hash"],
                current_password
            ):
                flash("Enter your current password to change your password.")
                return redirect(url_for("settings"))

            conn.execute(
                """
                UPDATE public.users
                SET name = %s,
                    email = %s,
                    password_hash = %s
                WHERE id = %s
                """,
                (
                    name,
                    email,
                    generate_password_hash(
                        new_password,
                        method="scrypt"
                    ),
                    session["user_id"]
                )
            )

        else:
            conn.execute(
                """
                UPDATE public.users
                SET name = %s,
                    email = %s
                WHERE id = %s
                """,
                (name, email, session["user_id"])
            )

        conn.commit()

    except IntegrityError:
        conn.rollback()
        flash("That email address is already in use.")
        return redirect(url_for("settings"))

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()

    flash("Your account has been updated.")
    return redirect(url_for("settings"))

@app.route("/account/delete", methods=["POST"])
def delete_account():
    user = get_current_user()

    if user is None:
        return redirect(url_for("login"))

    password = request.form.get("password", "")

    if not password:
        flash("Enter your password to delete your account.")
        return redirect(url_for("editor"))

    conn = get_db_connection()

    try:
        existing_user = conn.execute(
            """
            SELECT password_hash
            FROM public.users
            WHERE id = %s
            """,
            (session["user_id"],)
        ).fetchone()

        if existing_user is None:
            session.clear()
            return redirect(url_for("login"))

        if not check_password_hash(
            existing_user["password_hash"],
            password
        ):
            flash("Incorrect password. Your account was not deleted.")
            return redirect(url_for("editor"))

        conn.execute(
            """
            DELETE FROM public.users
            WHERE id = %s
            """,
            (session["user_id"],)
        )

        conn.commit()

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()

    session.clear()
    flash("Your account has been deleted.")
    return redirect(url_for("index"))

@app.route("/signup", methods=["GET", "POST"])
def signup():
    if request.method == "POST":
        is_json = request.is_json

        data = (
            request.get_json(silent=True)
            if is_json
            else request.form
        )

        if not hasattr(data, "get"):
            if is_json:
                return jsonify(
                    message="Please provide a valid name, email, and password."
                ), 400

            flash("Please provide a valid name, email, and password.")
            return redirect(url_for("signup"))

        name = data.get("name", "")
        email = data.get("email", "")
        password = data.get("password", "")

        if not all(
            isinstance(value, str)
            for value in (name, email, password)
        ):
            if is_json:
                return jsonify(
                    message="Please provide a valid name, email, and password."
                ), 400

            flash("Please provide a valid name, email, and password.")
            return redirect(url_for("signup"))

        name = name.strip()
        email = email.strip().lower()

        if not name or not email or not password:
            if is_json:
                return jsonify(
                    message="Name, email, and password are required."
                ), 400

            flash("Name, email, and password are required.")
            return redirect(url_for("signup"))
        if len(name) > 100:
            message = "Name must be 100 characters or fewer."
            if is_json:
                return jsonify(message=message), 400
            flash(message)
            return redirect(url_for("signup"))
        if len(email) > 254 or "@" not in email or "." not in email.rsplit("@", 1)[-1]:
            message = "Enter a valid email address."
            if is_json:
                return jsonify(message=message), 400
            flash(message)
            return redirect(url_for("signup"))
        if len(password) < 8:
            message = "Choose a password with at least 8 characters."
            if is_json:
                return jsonify(message=message), 400
            flash(message)
            return redirect(url_for("signup"))

        hashed_password = generate_password_hash(
            password,
            method="scrypt"
        )

        conn = get_db_connection()

        try:
            conn.execute(
                """
                INSERT INTO public.users
                    (name, email, password_hash)
                VALUES (%s, %s, %s)
                """,
                (name, email, hashed_password)
            )

            conn.commit()

        except IntegrityError:
            conn.rollback()

            if is_json:
                return jsonify(
                    message="Email already registered."
                ), 409

            flash("Email already registered.")
            return redirect(url_for("signup"))

        except Exception:
            conn.rollback()
            raise

        finally:
            conn.close()

        if is_json:
            return jsonify(
                redirectTo=url_for("login")
            ), 201

        return redirect(url_for("login"))

    return render_template("signup.html")

@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        data = (
            request.get_json(silent=True)
            if request.is_json
            else request.form
        )

        email_value = data.get("email", "") if hasattr(data, "get") else ""
        password = data.get("password", "") if hasattr(data, "get") else ""

        if not isinstance(email_value, str) or not isinstance(password, str):
            if request.is_json:
                return jsonify(message="Email and password must be text."), 400
            flash("Email and password must be text.")
            return redirect(url_for("login"))

        email = email_value.strip().lower()

        if not email or not password:
            if request.is_json:
                return jsonify(
                    message="Email and password are required."
                ), 400

            flash("Email and password are required.")
            return redirect(url_for("login"))

        conn = get_db_connection()

        try:
            user = conn.execute(
                """
                SELECT id, name, email, password_hash
                FROM public.users
                WHERE email = %s
                """,
                (email,)
            ).fetchone()
        finally:
            conn.close()

        if user and user.get("password_hash") and check_password_hash(
            user["password_hash"],
            password
        ):
            session.clear()
            remember_value = data.get("remember", False) if hasattr(data, "get") else False
            session.permanent = remember_value is True or str(remember_value).lower() in {
                "yes",
                "true",
                "1",
                "on",
            }
            session["user_id"] = user["id"]

            if request.is_json:
                return jsonify(
                    redirectTo=url_for("dashboard")
                )

            return redirect(url_for("dashboard"))

        if request.is_json:
            return jsonify(
                message="Invalid email or password."
            ), 401

        flash("Invalid email or password.")
        return redirect(url_for("login"))

    return render_template("login.html")

@app.route("/forgot-password", methods=["GET", "POST"])
def forgot_password():
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        if not email:
            flash("Enter your email address.")
            return redirect(url_for("forgot_password"))

        conn = get_db_connection()
        try:
            user = conn.execute(
                "SELECT email FROM public.users WHERE email = %s", (email,)
            ).fetchone()
        finally:
            conn.close()

        if user:
            token = password_reset_serializer().dumps(email)
            reset_url = url_for("reset_password", token=token, _external=True)
            try:
                send_password_reset_email(email, reset_url)
            except Exception:
                traceback.print_exc()

        flash("If an account exists for that email, a password reset link has been sent.")
        return redirect(url_for("forgot_password"))

    return render_template("forgot_password.html")

@app.route("/reset-password/<token>", methods=["GET", "POST"])
def reset_password(token):
    try:
        email = password_reset_serializer().loads(token, max_age=1800)
    except (BadSignature, SignatureExpired):
        return render_template("reset_password.html", invalid_link=True), 400

    if request.method == "POST":
        password = request.form.get("password", "")
        confirm_password = request.form.get("confirm_password", "")
        if len(password) < 8:
            flash("Choose a password with at least 8 characters.")
            return render_template("reset_password.html", invalid_link=False)
        if password != confirm_password:
            flash("The passwords do not match.")
            return render_template("reset_password.html", invalid_link=False)

        conn = get_db_connection()
        try:
            conn.execute(
                "UPDATE public.users SET password_hash = %s WHERE email = %s",
                (generate_password_hash(password), email),
            )
            conn.commit()
        finally:
            conn.close()
        flash("Your password has been reset. Log in with your new password.")
        return redirect(url_for("login"))

    return render_template("reset_password.html", invalid_link=False)

if __name__ == "__main__":
    app.run(
        debug=os.environ.get("FLASK_DEBUG") == "1"
    )
