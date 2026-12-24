-- 未登入時自動轉導 IdP（後台 SSO 設定的開關）。
ALTER TABLE sso_settings ADD COLUMN IF NOT EXISTS auto_login BOOLEAN NOT NULL DEFAULT FALSE;
