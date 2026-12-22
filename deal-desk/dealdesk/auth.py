import hmac
import os
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash
from pydantic import BaseModel, Field

from .db import connect

router = APIRouter(prefix="/admin", tags=["admin"])
bearer = HTTPBearer()
hasher = PasswordHash.recommended()


def _check_secret(given: str, env_name: str) -> None:
    expected = os.environ.get(env_name, "")
    if not expected or not hmac.compare_digest(given.encode(), expected.encode()):
        raise HTTPException(401, "Invalid secret")


def require_api_key(x_api_key: str = Header(...)) -> None:
    _check_secret(x_api_key, "API_KEY")


def require_webhook_secret(x_webhook_secret: str = Header(...)) -> None:
    _check_secret(x_webhook_secret, "WEBHOOK_SECRET")


def _bootstrap_admin(conn, email: str, password: str) -> None:
    """Create the first admin on its first login attempt, only if no admin exists."""
    want_email = os.environ.get("BOOTSTRAP_ADMIN_EMAIL", "").strip().lower()
    want_password = os.environ.get("BOOTSTRAP_ADMIN_PASSWORD", "")
    if not want_password or email != want_email:
        return
    if not hmac.compare_digest(password.encode(), want_password.encode()):
        return
    if conn.execute("select 1 from deal_desk.users where is_admin").fetchone():
        return
    conn.execute(
        "insert into deal_desk.users (id, email, password_hash, is_admin) "
        "values (%s, %s, %s, true) on conflict (email) do nothing",
        (uuid.uuid4(), email, hasher.hash(password)),
    )


def role_emails(conn, fallback: dict[str, str]) -> dict[str, str]:
    """Policy fallback, overridden by the newest active user holding each role."""
    merged = dict(fallback)
    rows = conn.execute(
        "select approval_role, email from deal_desk.users "
        "where is_active and approval_role is not null order by created_at"
    ).fetchall()
    for row in rows:
        merged[row["approval_role"]] = row["email"]
    return merged


class LoginBody(BaseModel):
    email: str
    password: str


class CreateUserBody(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=10)
    is_admin: bool = False
    approval_role: str | None = None


class UpdateUserBody(BaseModel):
    is_admin: bool | None = None
    approval_role: str | None = None  # empty string clears the role
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=10)


def require_admin(creds: HTTPAuthorizationCredentials = Depends(bearer)) -> dict:
    try:
        claims = jwt.decode(creds.credentials, os.environ["JWT_SECRET"], algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Token is invalid or expired.")
    with connect() as conn:
        user = conn.execute(
            "select id, email, is_admin, is_active from deal_desk.users where id = %s",
            (claims["sub"],),
        ).fetchone()
    if not user or not user["is_active"]:
        raise HTTPException(401, "User account is inactive or missing.")
    if not user["is_admin"]:
        raise HTTPException(403, "Admin access is required.")
    return user


@router.post("/login")
def login(body: LoginBody):
    email = body.email.strip().lower()
    with connect() as conn:
        _bootstrap_admin(conn, email, body.password)
        user = conn.execute("select * from deal_desk.users where email = %s", (email,)).fetchone()
    if not user or not user["is_active"] or not hasher.verify(body.password, user["password_hash"]):
        raise HTTPException(401, "Email or password is incorrect.")
    minutes = int(os.environ.get("JWT_EXPIRE_MINUTES", "480"))
    token = jwt.encode(
        {"sub": str(user["id"]), "exp": datetime.now(timezone.utc) + timedelta(minutes=minutes)},
        os.environ["JWT_SECRET"],
        algorithm="HS256",
    )
    return {"access_token": token, "token_type": "bearer"}


@router.get("/users")
def list_users(_: dict = Depends(require_admin)):
    with connect() as conn:
        return conn.execute(
            "select id, email, is_admin, approval_role, is_active, created_at "
            "from deal_desk.users order by email"
        ).fetchall()


@router.post("/users", status_code=201)
def create_user(body: CreateUserBody, _: dict = Depends(require_admin)):
    email = body.email.strip().lower()
    user_id = uuid.uuid4()
    with connect() as conn:
        created = conn.execute(
            "insert into deal_desk.users (id, email, password_hash, is_admin, approval_role) "
            "values (%s, %s, %s, %s, %s) on conflict (email) do nothing returning id",
            (user_id, email, hasher.hash(body.password), body.is_admin, body.approval_role or None),
        ).fetchone()
    if not created:
        raise HTTPException(409, "Email already exists.")
    return {"id": user_id, "email": email, "approval_role": body.approval_role}


@router.patch("/users/{user_id}")
def update_user(user_id: uuid.UUID, body: UpdateUserBody, admin: dict = Depends(require_admin)):
    if user_id == admin["id"] and (body.is_active is False or body.is_admin is False):
        raise HTTPException(400, "Admin cannot remove own active admin access.")
    changes = {}
    if body.is_admin is not None:
        changes["is_admin"] = body.is_admin
    if body.approval_role is not None:
        changes["approval_role"] = body.approval_role or None
    if body.is_active is not None:
        changes["is_active"] = body.is_active
    if body.password:
        changes["password_hash"] = hasher.hash(body.password)
    with connect() as conn:
        if not conn.execute("select 1 from deal_desk.users where id = %s", (user_id,)).fetchone():
            raise HTTPException(404, "User not found.")
        for column, value in changes.items():  # column names are fixed above
            conn.execute(f"update deal_desk.users set {column} = %s where id = %s", (value, user_id))
    return {"updated": True, "id": user_id}


@router.get("/requests")
def list_requests(_: dict = Depends(require_admin)):
    with connect() as conn:
        return conn.execute(
            "select id as request_id, quote_id, deal_id, payload_hash, policy_version, status, "
            "roles as required_approvers, created_at "
            "from deal_desk.approval_requests order by seq desc limit 100"
        ).fetchall()
