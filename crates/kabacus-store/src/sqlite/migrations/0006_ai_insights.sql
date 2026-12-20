-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
-- SPDX-License-Identifier: GPL-3.0-or-later

ALTER TABLE ai_settings ADD COLUMN insights_started INTEGER;
ALTER TABLE ai_settings ADD COLUMN insights TEXT;
ALTER TABLE ai_settings ADD COLUMN insights_pending INTEGER NOT NULL DEFAULT 0;
