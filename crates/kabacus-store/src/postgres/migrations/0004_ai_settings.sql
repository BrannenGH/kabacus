-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
-- SPDX-License-Identifier: GPL-3.0-or-later

CREATE TABLE ai_settings (
    ledger_id bigint NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    slot bigint NOT NULL,
    user_id bigint,
    settings text NOT NULL,
    PRIMARY KEY (ledger_id, slot),
    FOREIGN KEY (ledger_id, user_id) REFERENCES memberships (ledger_id, user_id) ON DELETE CASCADE,
    CHECK (slot = COALESCE(user_id, 0))
);

-- The same per-member scope as SimpleFIN access.
ALTER TABLE ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_settings_owner ON ai_settings
    USING (ledger_id = NULLIF(current_setting('kabacus.ledger', true), '')::bigint
           AND slot = NULLIF(current_setting('kabacus.simplefin_user', true), '')::bigint)
    WITH CHECK (ledger_id = NULLIF(current_setting('kabacus.ledger', true), '')::bigint
                AND slot = NULLIF(current_setting('kabacus.simplefin_user', true), '')::bigint);
