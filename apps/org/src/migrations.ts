import { auditTableStatements, migrate, nonceTableStatements, type Migration, type Sql } from "@polen/service";

export const orgMigrationLockKey = 7_302_442;
export const orgAuditLockKey = 7_302_441;
export const orgDirectoryLockKey = 7_302_443;
export const orgPoliciesLockKey = 7_302_444;
export const orgSpendLockKey = 7_302_445;
export const orgSkillPublishLockKey = 7_302_446;

export const orgMigrations: Migration[] = [
  {
    id: "org_0001_directory_audit",
    statements: [
      `CREATE TABLE org_people (
        id text PRIMARY KEY,
        email text NOT NULL UNIQUE,
        sub text,
        name text,
        role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_active_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE org_groups (
        id text PRIMARY KEY,
        name text NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE org_group_members (
        group_id text NOT NULL REFERENCES org_groups(id) ON DELETE CASCADE,
        person_id text NOT NULL REFERENCES org_people(id),
        PRIMARY KEY (group_id, person_id)
      )`,
      "CREATE INDEX org_group_members_person ON org_group_members (person_id)",
      `CREATE TABLE org_directory_changes (
        seq bigserial PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        change jsonb NOT NULL
      )`,
      `CREATE TABLE org_company (
        id integer PRIMARY KEY CHECK (id = 1),
        name text NOT NULL,
        time_zone text NOT NULL DEFAULT 'UTC'
      )`,
      `CREATE TABLE org_policies (
        id integer PRIMARY KEY CHECK (id = 1),
        version integer NOT NULL,
        body jsonb NOT NULL
      )`,
      ...nonceTableStatements("org_device_nonces"),
      ...auditTableStatements("org_audit_events"),
    ],
  },
  {
    id: "org_0002_connections",
    statements: [
      `CREATE TABLE org_connections (
        id text PRIMARY KEY,
        provider text NOT NULL,
        label text NOT NULL,
        base_url text,
        key_ciphertext bytea NOT NULL,
        key_nonce bytea NOT NULL,
        audience jsonb NOT NULL,
        models jsonb NOT NULL,
        status text NOT NULL CHECK (status IN ('working', 'failing')),
        failure jsonb,
        added_by text REFERENCES org_people(id),
        added_at timestamptz NOT NULL DEFAULT now(),
        key_replaced_at timestamptz
      )`,
    ],
  },
  {
    id: "org_0003_rules",
    statements: [
      `CREATE TABLE org_model_rules (
        key text PRIMARY KEY,
        audience jsonb NOT NULL
      )`,
      `CREATE TABLE org_limits (
        subject_kind text NOT NULL CHECK (subject_kind IN ('default', 'group', 'person')),
        subject_id text NOT NULL,
        per_person_micros bigint CHECK (per_person_micros >= 0),
        total_micros bigint CHECK (total_micros >= 0),
        PRIMARY KEY (subject_kind, subject_id),
        CHECK (subject_kind = 'group' OR total_micros IS NULL)
      )`,
    ],
  },
  {
    id: "org_0004_proxy_usage",
    statements: [
      `CREATE TABLE org_proxy_tokens (
        id text PRIMARY KEY,
        token_hash text NOT NULL UNIQUE,
        person_id text NOT NULL REFERENCES org_people(id),
        device_id text NOT NULL,
        engine text NOT NULL CHECK (engine IN ('chat', 'claude_code', 'codex')),
        connection_id text NOT NULL,
        session_id text NOT NULL,
        incognito_id text,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz
      )`,
      "CREATE INDEX org_proxy_tokens_person ON org_proxy_tokens (person_id)",
      `CREATE TABLE org_usage (
        id bigserial PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        month text NOT NULL,
        day date NOT NULL,
        person_id text NOT NULL REFERENCES org_people(id),
        billing_group_id text,
        connection_id text NOT NULL,
        model text NOT NULL,
        engine text NOT NULL,
        incognito_id text,
        input_tokens bigint NOT NULL DEFAULT 0,
        output_tokens bigint NOT NULL DEFAULT 0,
        cache_read_tokens bigint NOT NULL DEFAULT 0,
        cache_write_tokens bigint NOT NULL DEFAULT 0,
        cost_micros bigint NOT NULL DEFAULT 0,
        priced boolean NOT NULL,
        token_id text NOT NULL
      )`,
      "CREATE INDEX org_usage_person_month ON org_usage (person_id, month)",
      "CREATE INDEX org_usage_group_month ON org_usage (billing_group_id, month)",
      "CREATE INDEX org_usage_month_day ON org_usage (month, day)",
    ],
  },
  {
    id: "org_0005_model_prices",
    statements: [
      "ALTER TABLE org_model_rules ALTER COLUMN audience DROP NOT NULL",
      "ALTER TABLE org_model_rules ADD COLUMN input_micros_per_million bigint CHECK (input_micros_per_million >= 0)",
      "ALTER TABLE org_model_rules ADD COLUMN output_micros_per_million bigint CHECK (output_micros_per_million >= 0)",
      `ALTER TABLE org_model_rules ADD CONSTRAINT org_model_rules_price_whole
        CHECK ((input_micros_per_million IS NULL) = (output_micros_per_million IS NULL))`,
    ],
  },
  {
    id: "org_0006_chat_audit",
    statements: [
      `CREATE TABLE org_audit_chats (
        id text PRIMARY KEY,
        device_id text NOT NULL,
        chat_id text NOT NULL,
        person_id text NOT NULL REFERENCES org_people(id),
        title text,
        place jsonb,
        engine text NOT NULL,
        started_at timestamptz NOT NULL,
        last_at timestamptz NOT NULL,
        messages integer NOT NULL DEFAULT 0,
        files integer NOT NULL DEFAULT 0,
        model jsonb,
        reported_cost_micros bigint,
        incognito boolean NOT NULL,
        messages_removed integer NOT NULL DEFAULT 0,
        content_removed_at timestamptz,
        UNIQUE (device_id, chat_id)
      )`,
      "CREATE INDEX org_audit_chats_last_at ON org_audit_chats (last_at DESC, id)",
      "CREATE INDEX org_audit_chats_person ON org_audit_chats (person_id)",
      `CREATE TABLE org_audit_messages (
        chat_row_id text NOT NULL REFERENCES org_audit_chats(id),
        message_id text NOT NULL,
        role text NOT NULL CHECK (role IN ('user', 'assistant')),
        at timestamptz NOT NULL,
        text text NOT NULL,
        steps jsonb NOT NULL,
        files jsonb NOT NULL,
        model jsonb,
        cost_micros bigint,
        PRIMARY KEY (chat_row_id, message_id)
      )`,
      "CREATE INDEX org_audit_messages_at ON org_audit_messages (at)",
    ],
  },
  {
    id: "org_0007_connectors_skills",
    statements: [
      `CREATE TABLE org_connector_rules (
        id text PRIMARY KEY,
        audience jsonb,
        writes text CHECK (writes IN ('ask', 'allowed', 'never'))
      )`,
      `CREATE TABLE org_settings (
        id integer PRIMARY KEY CHECK (id = 1),
        custom_connectors text NOT NULL DEFAULT 'approval' CHECK (custom_connectors IN ('allowed', 'approval', 'blocked')),
        own_skills boolean NOT NULL DEFAULT true
      )`,
      `CREATE TABLE org_skills (
        id text PRIMARY KEY,
        name text NOT NULL,
        description text NOT NULL,
        body text NOT NULL,
        mode text NOT NULL CHECK (mode IN ('always', 'optional')),
        audience jsonb NOT NULL,
        published_at timestamptz NOT NULL DEFAULT now(),
        published_by text NOT NULL REFERENCES org_people(id)
      )`,
    ],
  },
  {
    id: "org_0008_managers",
    statements: [
      "ALTER TABLE org_people ADD COLUMN manager_id text REFERENCES org_people(id) ON DELETE SET NULL",
      "ALTER TABLE org_people ADD CONSTRAINT org_people_not_own_manager CHECK (manager_id IS NULL OR manager_id <> id)",
    ],
  },
  {
    id: "org_0009_custom_connectors_on_off",
    statements: [
      "ALTER TABLE org_settings DROP CONSTRAINT IF EXISTS org_settings_custom_connectors_check",
      "UPDATE org_settings SET custom_connectors = 'blocked' WHERE custom_connectors = 'approval'",
      "ALTER TABLE org_settings ALTER COLUMN custom_connectors SET DEFAULT 'blocked'",
      "ALTER TABLE org_settings ADD CONSTRAINT org_settings_custom_connectors_check CHECK (custom_connectors IN ('allowed', 'blocked'))",
    ],
  },
  {
    id: "org_0010_mail",
    statements: [
      `CREATE TABLE org_notification_settings (
        person_id text PRIMARY KEY REFERENCES org_people(id),
        shared boolean NOT NULL DEFAULT true,
        comments boolean NOT NULL DEFAULT true,
        spend boolean NOT NULL DEFAULT true,
        devices boolean NOT NULL DEFAULT true,
        locale text CHECK (locale IN ('en', 'pt-BR')),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE org_mail_outbox (
        id text PRIMARY KEY,
        dedupe_key text NOT NULL UNIQUE,
        person_id text NOT NULL REFERENCES org_people(id),
        topic text NOT NULL CHECK (topic IN ('shared', 'comments', 'spend', 'devices')),
        recipient text NOT NULL,
        from_name text NOT NULL,
        subject text NOT NULL,
        text_body text NOT NULL,
        html_body text NOT NULL,
        message_id text NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
        attempts integer NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL,
        locked_until timestamptz,
        last_error text,
        created_at timestamptz NOT NULL,
        finished_at timestamptz
      )`,
      "CREATE INDEX org_mail_outbox_due ON org_mail_outbox (next_attempt_at) WHERE status = 'pending'",
      "CREATE INDEX org_mail_outbox_finished ON org_mail_outbox (finished_at) WHERE status <> 'pending'",
    ],
  },
  {
    id: "org_0011_connector_addresses",
    statements: [
      `CREATE TABLE org_connector_addresses (
        id text PRIMARY KEY,
        name text NOT NULL,
        url text NOT NULL UNIQUE,
        added_by text REFERENCES org_people(id) ON DELETE SET NULL,
        added_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    id: "org_0012_connector_requests",
    statements: [
      `CREATE TABLE org_connector_requests (
        id text PRIMARY KEY,
        person_id text NOT NULL REFERENCES org_people(id) ON DELETE CASCADE,
        name text NOT NULL,
        url text NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
        created_at timestamptz NOT NULL DEFAULT now(),
        decided_by text REFERENCES org_people(id) ON DELETE SET NULL,
        decided_at timestamptz
      )`,
      "CREATE UNIQUE INDEX org_connector_requests_open ON org_connector_requests (person_id, url) WHERE status = 'pending'",
    ],
  },
  {
    id: "org_0013_skill_files",
    statements: [
      "ALTER TABLE org_skills ADD COLUMN version integer NOT NULL DEFAULT 1",
      `CREATE TABLE org_skill_files (
        skill_id text NOT NULL REFERENCES org_skills(id) ON DELETE CASCADE,
        path text NOT NULL,
        sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
        size integer NOT NULL CHECK (size >= 0),
        bytes bytea NOT NULL,
        PRIMARY KEY (skill_id, path)
      )`,
      "CREATE INDEX org_skill_files_digest ON org_skill_files (skill_id, sha256)",
    ],
  },
  {
    id: "org_0014_managed_connectors",
    statements: [
      `CREATE TABLE org_managed_connectors (
        id text PRIMARY KEY,
        name text NOT NULL,
        url text,
        catalog_id text,
        identity text NOT NULL CHECK (identity IN ('person', 'polen', 'shared')),
        audience_claim text,
        audience jsonb NOT NULL,
        secret_ciphertext bytea,
        secret_nonce bytea,
        tools jsonb,
        tools_listed_at timestamptz,
        added_by text REFERENCES org_people(id) ON DELETE SET NULL,
        added_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((secret_ciphertext IS NULL) = (secret_nonce IS NULL)),
        CHECK (identity <> 'shared' OR secret_ciphertext IS NOT NULL)
      )`,
      `CREATE TABLE org_managed_connector_tool_rules (
        connector_id text NOT NULL REFERENCES org_managed_connectors(id) ON DELETE CASCADE,
        tool_name text NOT NULL,
        writes text NOT NULL CHECK (writes IN ('ask', 'allowed', 'never')),
        PRIMARY KEY (connector_id, tool_name)
      )`,
    ],
  },
  {
    id: "org_0015_managed_connector_oauth_client",
    statements: [
      `ALTER TABLE org_managed_connectors
        ADD COLUMN oauth_client_id text,
        ADD COLUMN oauth_secret_ciphertext bytea,
        ADD COLUMN oauth_secret_nonce bytea`,
      `ALTER TABLE org_managed_connectors ADD CONSTRAINT org_managed_connectors_oauth_client_complete
        CHECK ((oauth_client_id IS NULL) = (oauth_secret_ciphertext IS NULL)
          AND (oauth_secret_ciphertext IS NULL) = (oauth_secret_nonce IS NULL))`,
    ],
  },
  {
    id: "org_0016_ai_tasks",
    statements: [
      `CREATE TABLE org_ai_tasks (
        kind text PRIMARY KEY,
        connection_id text NOT NULL REFERENCES org_connections(id) ON DELETE CASCADE,
        model_id text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    id: "org_0017_usage_estimated",
    statements: ["ALTER TABLE org_usage ADD COLUMN estimated boolean NOT NULL DEFAULT false"],
  },
  {
    id: "org_0018_spend_reservations",
    statements: [
      `CREATE TABLE org_spend_reservations (
        id bigserial PRIMARY KEY,
        person_id text NOT NULL REFERENCES org_people(id),
        billing_group_id text,
        month text NOT NULL,
        cost_micros bigint NOT NULL CHECK (cost_micros >= 0),
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL
      )`,
      "CREATE INDEX org_spend_reservations_person_month ON org_spend_reservations (person_id, month)",
      "CREATE INDEX org_spend_reservations_group_month ON org_spend_reservations (billing_group_id, month)",
    ],
  },
  {
    id: "org_0019_managed_connector_tool_reviews",
    statements: [
      `CREATE TABLE org_managed_connector_tool_reviews (
        connector_id text NOT NULL REFERENCES org_managed_connectors(id) ON DELETE CASCADE,
        tool_name text NOT NULL,
        reads boolean NOT NULL,
        read_only_hint boolean NOT NULL,
        destructive_hint boolean NOT NULL,
        reviewed_by text REFERENCES org_people(id) ON DELETE SET NULL,
        reviewed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (connector_id, tool_name)
      )`,
      "ALTER TABLE org_managed_connectors ADD COLUMN tools_pinned_at timestamptz",
      `INSERT INTO org_managed_connector_tool_reviews (connector_id, tool_name, reads, read_only_hint, destructive_hint)
       SELECT connector.id, tool.name, coalesce(tool."readOnly", false), coalesce(tool."readOnly", false),
         coalesce(tool.destructive, false)
       FROM org_managed_connectors connector
       CROSS JOIN LATERAL jsonb_to_recordset(
         CASE WHEN jsonb_typeof(connector.tools) = 'array' THEN connector.tools ELSE '[]'::jsonb END
       ) AS tool(name text, "readOnly" boolean, destructive boolean)
       WHERE tool.name IS NOT NULL
       ON CONFLICT DO NOTHING`,
      "UPDATE org_managed_connectors SET tools_pinned_at = now() WHERE tools IS NOT NULL",
    ],
  },
  {
    id: "org_0020_slack_app",
    statements: [
      `CREATE TABLE org_slack_app (
        id boolean PRIMARY KEY DEFAULT true CHECK (id),
        bot_token_ciphertext bytea NOT NULL,
        bot_token_nonce bytea NOT NULL,
        app_token_ciphertext bytea NOT NULL,
        app_token_nonce bytea NOT NULL,
        team_id text NOT NULL,
        team_name text NOT NULL,
        bot_user_id text NOT NULL,
        bot_name text NOT NULL,
        updated_by text REFERENCES org_people(id) ON DELETE SET NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    id: "org_0021_slack_events",
    statements: [
      `CREATE TABLE org_slack_listener (
        id smallint PRIMARY KEY CHECK (id = 1),
        holder text NOT NULL,
        expires_at timestamptz NOT NULL
      )`,
      `CREATE TABLE org_slack_events (
        id text PRIMARY KEY,
        team_id text NOT NULL,
        kind text NOT NULL CHECK (kind IN ('mention', 'direct')),
        channel_id text NOT NULL,
        user_id text NOT NULL,
        user_team_id text,
        message_ts text NOT NULL,
        thread_ts text,
        text text NOT NULL,
        status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
        attempts integer NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (channel_id, message_ts)
      )`,
      "CREATE INDEX org_slack_events_due ON org_slack_events (status, next_attempt_at)",
    ],
  },
  {
    id: "org_0022_slack_replies",
    statements: [
      "ALTER TABLE org_slack_events ADD COLUMN person_id text REFERENCES org_people(id) ON DELETE SET NULL",
      "ALTER TABLE org_slack_events ADD COLUMN request_id text",
      "ALTER TABLE org_slack_events ADD COLUMN started_at timestamptz",
      "ALTER TABLE org_slack_events ADD COLUMN approval_noticed boolean NOT NULL DEFAULT false",
      "ALTER TABLE org_slack_events ADD COLUMN failures integer NOT NULL DEFAULT 0",
      "ALTER TABLE org_slack_events ADD COLUMN outcome text",
    ],
  },
  {
    id: "org_0023_company_agents",
    statements: [
      `CREATE TABLE org_agents (
        id text PRIMARY KEY REFERENCES org_people(id),
        slug text NOT NULL UNIQUE,
        name text NOT NULL,
        description text NOT NULL DEFAULT '',
        instructions text NOT NULL DEFAULT '',
        instructions_version integer NOT NULL DEFAULT 1 CHECK (instructions_version >= 1),
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
        daily_cap_micros bigint NOT NULL CHECK (daily_cap_micros >= 0),
        browser boolean NOT NULL DEFAULT true,
        connector_reads text NOT NULL DEFAULT 'allowed' CHECK (connector_reads IN ('allowed', 'ask')),
        connector_writes text NOT NULL DEFAULT 'never' CHECK (connector_writes IN ('ask', 'never')),
        connection_id text REFERENCES org_connections(id) ON DELETE SET NULL,
        created_by text REFERENCES org_people(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE org_agent_members (
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        email text NOT NULL,
        role text NOT NULL CHECK (role IN ('owner', 'editor', 'operator')),
        added_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (agent_id, email)
      )`,
      `CREATE TABLE org_agent_groups (
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        group_id text NOT NULL REFERENCES org_groups(id) ON DELETE CASCADE,
        PRIMARY KEY (agent_id, group_id)
      )`,
      "CREATE INDEX org_agent_groups_group ON org_agent_groups (group_id)",
      `CREATE TABLE org_managed_connector_agents (
        connector_id text NOT NULL REFERENCES org_managed_connectors(id) ON DELETE CASCADE,
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        PRIMARY KEY (connector_id, agent_id)
      )`,
    ],
  },
  {
    id: "org_0024_request_queues",
    statements: [
      `CREATE TABLE org_request_queues (
        id text PRIMARY KEY,
        agent_id text NOT NULL UNIQUE REFERENCES org_agents(id) ON DELETE CASCADE,
        name text NOT NULL,
        code_prefix text NOT NULL UNIQUE CHECK (code_prefix ~ '^[A-Z]{2,8}$'),
        next_number integer NOT NULL DEFAULT 1 CHECK (next_number >= 1),
        live boolean NOT NULL DEFAULT false,
        channels jsonb NOT NULL,
        rules jsonb NOT NULL,
        digest_sent_on date,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE org_request_queue_members (
        queue_id text NOT NULL REFERENCES org_request_queues(id) ON DELETE CASCADE,
        roster text NOT NULL,
        email text NOT NULL,
        position integer NOT NULL,
        active boolean NOT NULL DEFAULT true,
        away_until timestamptz,
        last_assigned_at timestamptz,
        PRIMARY KEY (queue_id, roster, email)
      )`,
      `CREATE TABLE org_requests (
        id text PRIMARY KEY,
        queue_id text NOT NULL REFERENCES org_request_queues(id) ON DELETE CASCADE,
        number integer NOT NULL,
        code text NOT NULL,
        title text NOT NULL,
        summary text NOT NULL DEFAULT '',
        description text,
        stage text NOT NULL CHECK (stage IN ('new', 'investigating', 'building', 'waiting_requester', 'done', 'closed')),
        on_hold boolean NOT NULL DEFAULT false,
        closed_reason text CHECK (closed_reason IN ('resolved', 'cancelled', 'no_reply', 'done_unconfirmed', 'thanked', 'duplicate', 'manual')),
        classification jsonb NOT NULL DEFAULT '{}'::jsonb,
        requester_slack_id text,
        requester_email text,
        requester_name text,
        requester_resolved_at timestamptz,
        assignee_email text,
        roster text,
        source text NOT NULL CHECK (source IN ('slack_channel', 'slack_direct')),
        slack_channel text,
        slack_thread_ts text,
        duplicate_of text,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        stage_changed_at timestamptz NOT NULL,
        last_activity_at timestamptz NOT NULL,
        closed_at timestamptz,
        stale_asked_at timestamptz,
        imported_at timestamptz,
        UNIQUE (queue_id, number),
        UNIQUE (queue_id, code),
        CHECK ((stage = 'closed') = (closed_reason IS NOT NULL))
      )`,
      "CREATE INDEX org_requests_queue_stage ON org_requests (queue_id, stage)",
      "CREATE INDEX org_requests_requester ON org_requests (requester_email)",
      "CREATE INDEX org_requests_assignee ON org_requests (assignee_email) WHERE stage <> 'closed'",
      "CREATE INDEX org_requests_unresolved ON org_requests (requester_slack_id) WHERE requester_email IS NULL AND requester_resolved_at IS NULL",
      `CREATE TABLE org_request_events (
        id bigserial PRIMARY KEY,
        request_id text NOT NULL REFERENCES org_requests(id) ON DELETE CASCADE,
        at timestamptz NOT NULL,
        kind text NOT NULL CHECK (kind IN ('message', 'comment', 'stage', 'assignment', 'pull_request', 'handoff', 'notice')),
        voice text CHECK (voice IN ('person', 'agent', 'team', 'system')),
        author text,
        text text,
        detail jsonb NOT NULL DEFAULT '{}'::jsonb,
        imported boolean NOT NULL DEFAULT false,
        text_removed_at timestamptz
      )`,
      "CREATE INDEX org_request_events_request ON org_request_events (request_id, at)",
      "CREATE INDEX org_request_events_text_at ON org_request_events (at) WHERE text IS NOT NULL",
    ],
  },
  {
    id: "org_0025_request_inbox",
    statements: [
      "ALTER TABLE org_request_queues ADD COLUMN slack_icon_url text",
      `CREATE TABLE org_request_inbox (
        id text PRIMARY KEY,
        queue_id text NOT NULL REFERENCES org_request_queues(id) ON DELETE CASCADE,
        team_id text NOT NULL,
        channel_id text NOT NULL,
        user_id text NOT NULL,
        user_team_id text,
        message_ts text NOT NULL,
        thread_ts text,
        thread_root text NOT NULL,
        text text NOT NULL,
        mentions_agent boolean NOT NULL DEFAULT false,
        status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
        request_id text REFERENCES org_requests(id) ON DELETE SET NULL,
        turn_id text,
        started_at timestamptz,
        failures integer NOT NULL DEFAULT 0,
        outcome text,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (channel_id, message_ts)
      )`,
      "CREATE INDEX org_request_inbox_due ON org_request_inbox (status, next_attempt_at)",
      "CREATE INDEX org_request_inbox_thread ON org_request_inbox (queue_id, channel_id, thread_root)",
    ],
  },
  {
    id: "org_0026_request_approvals",
    statements: [
      `CREATE TABLE org_request_approvals (
        id text PRIMARY KEY,
        queue_id text NOT NULL REFERENCES org_request_queues(id) ON DELETE CASCADE,
        request_id text NOT NULL REFERENCES org_requests(id) ON DELETE CASCADE,
        inbox_id text NOT NULL,
        turn_id text NOT NULL,
        approval_id text NOT NULL,
        kind text NOT NULL,
        title text NOT NULL,
        detail text NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
        decided_by text,
        decided_via text CHECK (decided_via IN ('slack', 'polen', 'expiry')),
        decided_at timestamptz,
        relayed_at timestamptz,
        messages jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        UNIQUE (turn_id, approval_id)
      )`,
      "CREATE INDEX org_request_approvals_queue ON org_request_approvals (queue_id, status)",
      "CREATE INDEX org_request_approvals_turn ON org_request_approvals (turn_id)",
      `CREATE TABLE org_request_approval_clicks (
        id text PRIMARY KEY,
        approval_id text NOT NULL REFERENCES org_request_approvals(id) ON DELETE CASCADE,
        team_id text NOT NULL,
        slack_user_id text NOT NULL,
        channel_id text,
        decision text NOT NULL CHECK (decision IN ('approve', 'deny')),
        status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done')),
        outcome text,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      "CREATE INDEX org_request_approval_clicks_due ON org_request_approval_clicks (status, created_at)",
      "ALTER TABLE org_request_inbox ADD COLUMN incoming_recorded boolean NOT NULL DEFAULT false",
    ],
  },
  {
    id: "org_0027_people_picture",
    statements: ["ALTER TABLE org_people ADD COLUMN picture text"],
  },
  {
    id: "org_0028_agent_model",
    statements: ["ALTER TABLE org_agents ADD COLUMN model_id text"],
  },
  {
    id: "org_0029_autonomous_agents",
    statements: [
      "ALTER TABLE org_agents DROP CONSTRAINT IF EXISTS org_agents_connector_reads_check",
      "ALTER TABLE org_agents DROP CONSTRAINT IF EXISTS org_agents_connector_writes_check",
      "UPDATE org_agents SET connector_reads = 'allowed' WHERE connector_reads = 'ask'",
      "UPDATE org_agents SET connector_writes = 'never' WHERE connector_writes = 'ask'",
      "ALTER TABLE org_agents ADD CONSTRAINT org_agents_connector_reads_check CHECK (connector_reads IN ('allowed', 'never'))",
      "ALTER TABLE org_agents ADD CONSTRAINT org_agents_connector_writes_check CHECK (connector_writes IN ('allowed', 'never'))",
    ],
  },
  {
    id: "org_0031_agent_skills",
    statements: [
      `CREATE TABLE org_agent_skills (
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        skill_id text NOT NULL REFERENCES org_skills(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (agent_id, skill_id)
      )`,
      "CREATE INDEX org_agent_skills_skill ON org_agent_skills (skill_id)",
    ],
  },
  {
    id: "org_0032_http_api_connectors",
    statements: [
      "ALTER TABLE org_managed_connectors ADD COLUMN kind text NOT NULL DEFAULT 'mcp' CHECK (kind IN ('mcp', 'http_api'))",
      "ALTER TABLE org_managed_connectors ADD COLUMN http_api jsonb",
      `ALTER TABLE org_managed_connectors ADD CONSTRAINT org_managed_connectors_http_api_shape
        CHECK ((kind = 'http_api') = (http_api IS NOT NULL))`,
    ],
  },
  {
    id: "org_0030_agent_places",
    statements: [
      `CREATE TABLE org_agent_slack_channels (
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        channel_id text NOT NULL,
        name text,
        mode text NOT NULL CHECK (mode IN ('all', 'mention')),
        enabled boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (channel_id)
      )`,
      "CREATE INDEX org_agent_slack_channels_agent ON org_agent_slack_channels (agent_id)",
      `CREATE TABLE org_agent_api_keys (
        id text PRIMARY KEY,
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        name text NOT NULL,
        hash text NOT NULL UNIQUE,
        prefix text NOT NULL,
        created_by text,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz,
        revoked_at timestamptz
      )`,
      "CREATE INDEX org_agent_api_keys_agent ON org_agent_api_keys (agent_id)",
      `CREATE TABLE org_agent_webhooks (
        agent_id text PRIMARY KEY REFERENCES org_agents(id) ON DELETE CASCADE,
        url text NOT NULL,
        secret_ciphertext bytea NOT NULL,
        secret_nonce bytea NOT NULL,
        events text[] NOT NULL,
        last_delivery_at timestamptz,
        last_status text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE org_agent_direct_messages (
        id text PRIMARY KEY,
        seq bigserial NOT NULL,
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        source text NOT NULL CHECK (source IN ('slack', 'api')),
        api_key_id text REFERENCES org_agent_api_keys(id) ON DELETE SET NULL,
        thread_key text NOT NULL,
        external_thread_key text,
        idempotency_key text,
        text text NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        team_id text,
        channel_id text,
        user_id text,
        user_team_id text,
        message_ts text,
        thread_ts text,
        thread_root text,
        mentions_agent boolean NOT NULL DEFAULT false,
        status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
        outcome text,
        turn_id text,
        answer text,
        error_code text,
        started_at timestamptz,
        failures integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (channel_id, message_ts)
      )`,
      "CREATE INDEX org_agent_direct_messages_due ON org_agent_direct_messages (status, next_attempt_at)",
      "CREATE INDEX org_agent_direct_messages_thread ON org_agent_direct_messages (agent_id, thread_key)",
      `CREATE UNIQUE INDEX org_agent_direct_messages_idempotency ON org_agent_direct_messages (agent_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL`,
      "CREATE INDEX org_agent_direct_messages_key ON org_agent_direct_messages (api_key_id, created_at)",
    ],
  },
  {
    id: "org_0033_drop_request_queue",
    statements: [
      "DROP TABLE IF EXISTS org_request_approval_clicks CASCADE",
      "DROP TABLE IF EXISTS org_request_approvals CASCADE",
      "DROP TABLE IF EXISTS org_request_inbox CASCADE",
      "DROP TABLE IF EXISTS org_request_events CASCADE",
      "DROP TABLE IF EXISTS org_requests CASCADE",
      "DROP TABLE IF EXISTS org_request_queue_members CASCADE",
      "DROP TABLE IF EXISTS org_request_queues CASCADE",
    ],
  },
  {
    id: "org_0034_agent_whatsapp",
    statements: [
      `CREATE TABLE org_agent_whatsapp (
        agent_id text PRIMARY KEY REFERENCES org_agents(id) ON DELETE CASCADE,
        phone_number_id text NOT NULL UNIQUE,
        display_phone text NOT NULL,
        access_token_ciphertext bytea NOT NULL,
        access_token_nonce bytea NOT NULL,
        app_secret_ciphertext bytea NOT NULL,
        app_secret_nonce bytea NOT NULL,
        verify_token text NOT NULL UNIQUE,
        allowed_senders text[] NOT NULL DEFAULT '{}',
        anyone boolean NOT NULL DEFAULT false,
        enabled boolean NOT NULL DEFAULT true,
        last_inbound_at timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      "ALTER TABLE org_agent_direct_messages DROP CONSTRAINT IF EXISTS org_agent_direct_messages_source_check",
      `ALTER TABLE org_agent_direct_messages ADD CONSTRAINT org_agent_direct_messages_source_check
        CHECK (source IN ('slack', 'api', 'whatsapp'))`,
      "ALTER TABLE org_agent_direct_messages ADD COLUMN sender text",
      "ALTER TABLE org_agent_direct_messages ADD COLUMN external_message_id text",
      "ALTER TABLE org_agent_direct_messages ADD COLUMN delivered_chunks integer NOT NULL DEFAULT 0",
      `CREATE UNIQUE INDEX org_agent_direct_messages_external ON org_agent_direct_messages (agent_id, external_message_id)
        WHERE external_message_id IS NOT NULL`,
      "CREATE INDEX org_agent_direct_messages_sender ON org_agent_direct_messages (agent_id, sender, created_at)",
    ],
  },
  {
    id: "org_0035_agent_responses",
    statements: [
      "ALTER TABLE org_agent_webhooks ADD COLUMN format text NOT NULL DEFAULT 'polen'",
      "ALTER TABLE org_agent_webhooks ALTER COLUMN format SET DEFAULT 'standard'",
      `ALTER TABLE org_agent_webhooks ADD CONSTRAINT org_agent_webhooks_format_check
        CHECK (format IN ('standard', 'polen'))`,
      "ALTER TABLE org_agent_direct_messages ADD COLUMN previous_response_id text",
      "ALTER TABLE org_agent_direct_messages ADD COLUMN conversation_id text",
      "ALTER TABLE org_agent_direct_messages ADD COLUMN background boolean NOT NULL DEFAULT false",
      "ALTER TABLE org_agent_direct_messages ADD COLUMN finished_at timestamptz",
    ],
  },
  {
    id: "org_0036_agent_message_files",
    statements: [
      `CREATE TABLE org_agent_message_files (
        id text PRIMARY KEY,
        message_id text NOT NULL REFERENCES org_agent_direct_messages(id) ON DELETE CASCADE,
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        position integer NOT NULL CHECK (position >= 0),
        name text NOT NULL,
        mime text NOT NULL,
        size integer NOT NULL CHECK (size >= 0),
        bytes bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (message_id, position)
      )`,
      "CREATE INDEX org_agent_message_files_created ON org_agent_message_files (created_at)",
    ],
  },
  {
    id: "org_0037_agent_commands",
    statements: ["ALTER TABLE org_agents ADD COLUMN IF NOT EXISTS commands boolean NOT NULL DEFAULT true"],
  },
  {
    id: "org_0038_agent_output_files",
    statements: [
      `ALTER TABLE org_agent_message_files ADD COLUMN IF NOT EXISTS direction text NOT NULL DEFAULT 'input'
        CHECK (direction IN ('input', 'output'))`,
    ],
  },
  {
    id: "org_0039_agent_turns",
    statements: [
      `CREATE TABLE org_agent_turns (
        id text PRIMARY KEY,
        agent_id text NOT NULL REFERENCES org_agents(id) ON DELETE CASCADE,
        message_id text NOT NULL UNIQUE,
        source text NOT NULL CHECK (source IN ('slack', 'api', 'whatsapp')),
        conversation_key text,
        received_at timestamptz NOT NULL,
        started_at timestamptz,
        ended_at timestamptz,
        instructions_version integer,
        instructions_hash text,
        engine_conversation_id text,
        model text,
        tools jsonb NOT NULL DEFAULT '[]',
        outcome text,
        error_code text,
        input_tokens bigint,
        output_tokens bigint,
        cost_micros bigint
      )`,
      "CREATE INDEX org_agent_turns_agent ON org_agent_turns (agent_id, received_at DESC)",
      "CREATE INDEX org_agent_turns_conversation ON org_agent_turns (agent_id, conversation_key, received_at DESC)",
    ],
  },
  {
    id: "org_0040_agent_computers",
    statements: [
      `CREATE TABLE org_agent_computers (
        agent_id text PRIMARY KEY REFERENCES org_agents(id) ON DELETE CASCADE,
        identity_audiences text[] NOT NULL DEFAULT '{}',
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    id: "org_0041_agent_computer_spec",
    statements: [
      "ALTER TABLE org_agent_computers ADD COLUMN IF NOT EXISTS image_key text",
      "ALTER TABLE org_agent_computers ADD COLUMN IF NOT EXISTS disk_gi integer CHECK (disk_gi > 0)",
      "ALTER TABLE org_agent_computers ADD COLUMN IF NOT EXISTS network_profile text",
    ],
  },
  {
    id: "org_0042_agent_drive_folder",
    statements: [
      "ALTER TABLE org_agents ADD COLUMN IF NOT EXISTS drive_folder_id text",
      "ALTER TABLE org_agents ADD COLUMN IF NOT EXISTS drive_folder_by text REFERENCES org_people(id)",
    ],
  },
  {
    id: "org_0043_skill_publish_keys",
    statements: [
      "ALTER TABLE org_skills ADD COLUMN IF NOT EXISTS managed_by text CHECK (managed_by IN ('automation'))",
      `CREATE TABLE IF NOT EXISTS org_skill_publish_keys (
        id text PRIMARY KEY,
        name text NOT NULL,
        hash text NOT NULL UNIQUE,
        prefix text NOT NULL,
        created_by text NOT NULL REFERENCES org_people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz,
        revoked_at timestamptz
      )`,
    ],
  },
  {
    id: "org_0044_group_managed_by",
    statements: ["ALTER TABLE org_groups ADD COLUMN IF NOT EXISTS managed_by text CHECK (managed_by IN ('colmeia'))"],
  },
  {
    id: "org_0045_phone_widgets",
    statements: [
      `CREATE TABLE org_phone_widgets (
        id text PRIMARY KEY,
        person_id text NOT NULL REFERENCES org_people(id) ON DELETE CASCADE,
        family text NOT NULL,
        revision text NOT NULL,
        connector_id text NOT NULL,
        tool text NOT NULL,
        recipe jsonb NOT NULL,
        time_zone text NOT NULL,
        locale text NOT NULL,
        state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'stopped')),
        problem text,
        failures integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        read_at timestamptz,
        next_read_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (person_id, family)
      )`,
      "CREATE INDEX org_phone_widgets_due ON org_phone_widgets (next_read_at) WHERE state = 'active'",
    ],
  },
  {
    id: "org_0046_managed_connector_widget_url",
    statements: ["ALTER TABLE org_managed_connectors ADD COLUMN widget_url text"],
  },
];

export function migrateOrg(sql: Sql): Promise<void> {
  return migrate(sql, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: orgMigrations });
}
