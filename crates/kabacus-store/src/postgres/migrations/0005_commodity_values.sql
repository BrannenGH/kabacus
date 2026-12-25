-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
-- SPDX-License-Identifier: GPL-3.0-or-later

ALTER TABLE commodities ADD COLUMN main_currency BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE commodities ADD COLUMN prices TEXT;
