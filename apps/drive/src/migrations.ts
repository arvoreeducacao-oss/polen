import { auditTableStatements, nonceTableStatements, type Migration } from "@polen/service";

export const driveMigrations: Migration[] = [
  {
    id: "drive_0001_people_devices_audit",
    statements: [
      `CREATE TABLE people (
        id text PRIMARY KEY,
        email text NOT NULL UNIQUE,
        name text,
        manager_id text REFERENCES people(id),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        seen_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE devices (
        id text PRIMARY KEY,
        kind text NOT NULL CHECK (kind IN ('computer', 'desktop')),
        name text NOT NULL,
        person_id text NOT NULL REFERENCES people(id),
        public_key bytea,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz,
        UNIQUE (kind, name)
      )`,
      ...nonceTableStatements(),
      ...auditTableStatements("audit_events"),
    ],
  },
  {
    id: "drive_0002_items_versions_grants",
    statements: [
      `CREATE TABLE groups (
        id text PRIMARY KEY,
        name text NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE group_members (
        group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        person_id text NOT NULL REFERENCES people(id),
        PRIMARY KEY (group_id, person_id)
      )`,
      "CREATE INDEX group_members_person ON group_members (person_id)",
      `CREATE TABLE items (
        id text PRIMARY KEY,
        kind text NOT NULL CHECK (kind IN ('folder', 'conversation', 'artifact', 'project', 'file')),
        title text NOT NULL,
        parent_id text REFERENCES items(id),
        owner_id text REFERENCES people(id),
        team_folder boolean NOT NULL DEFAULT false,
        current_version integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        trashed_at timestamptz,
        CHECK (team_folder = (owner_id IS NULL)),
        CHECK (NOT team_folder OR kind = 'folder')
      )`,
      "CREATE INDEX items_parent ON items (parent_id)",
      "CREATE INDEX items_owner_root ON items (owner_id) WHERE parent_id IS NULL",
      `CREATE TABLE item_ancestors (
        item_id text NOT NULL REFERENCES items(id),
        ancestor_id text NOT NULL REFERENCES items(id),
        depth integer NOT NULL,
        PRIMARY KEY (item_id, ancestor_id)
      )`,
      "CREATE INDEX item_ancestors_ancestor ON item_ancestors (ancestor_id)",
      `CREATE TABLE versions (
        item_id text NOT NULL REFERENCES items(id),
        number integer NOT NULL,
        author_id text NOT NULL REFERENCES people(id),
        manifest jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, number)
      )`,
      `CREATE TABLE grants (
        item_id text NOT NULL REFERENCES items(id),
        principal_kind text NOT NULL CHECK (principal_kind IN ('person', 'group')),
        principal_id text NOT NULL,
        role text NOT NULL CHECK (role IN ('viewer', 'commenter', 'editor')),
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, principal_kind, principal_id)
      )`,
      "CREATE INDEX grants_principal ON grants (principal_kind, principal_id)",
    ],
  },
  {
    id: "drive_0003_blobs",
    statements: [
      `CREATE TABLE blobs (
        sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
        size bigint NOT NULL CHECK (size >= 0),
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE blob_uploads (
        sha256 text NOT NULL REFERENCES blobs(sha256),
        person_id text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (sha256, person_id)
      )`,
      `CREATE TABLE version_blobs (
        item_id text NOT NULL,
        number integer NOT NULL,
        sha256 text NOT NULL REFERENCES blobs(sha256),
        PRIMARY KEY (item_id, number, sha256),
        FOREIGN KEY (item_id, number) REFERENCES versions(item_id, number)
      )`,
      "CREATE INDEX version_blobs_item_sha ON version_blobs (item_id, sha256)",
    ],
  },
  {
    id: "drive_0004_directory",
    statements: [
      "ALTER TABLE people ADD COLUMN org_id text UNIQUE",
      "ALTER TABLE people ADD COLUMN role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member'))",
      "ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_name_key",
      `CREATE TABLE directory_cursor (
        id smallint PRIMARY KEY CHECK (id = 1),
        seq bigint NOT NULL DEFAULT 0 CHECK (seq >= 0),
        synced_at timestamptz
      )`,
      "INSERT INTO directory_cursor (id, seq) VALUES (1, 0)",
    ],
  },
  {
    id: "drive_0005_access_requests",
    statements: [
      `CREATE TABLE access_requests (
        item_id text NOT NULL REFERENCES items(id),
        person_id text NOT NULL REFERENCES people(id),
        role text NOT NULL CHECK (role IN ('viewer', 'commenter', 'editor')),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, person_id)
      )`,
    ],
  },
  {
    id: "drive_0006_departures",
    statements: [
      "ALTER TABLE people ADD COLUMN inactive_since timestamptz",
      "UPDATE people SET inactive_since = now() WHERE NOT active",
    ],
  },
  {
    id: "drive_0007_policy",
    statements: [
      `CREATE TABLE drive_policy (
        id smallint PRIMARY KEY CHECK (id = 1),
        policy jsonb NOT NULL,
        updated_by text REFERENCES people(id),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      "CREATE INDEX audit_events_actor ON audit_events (actor_id, seq)",
      "CREATE INDEX audit_events_item ON audit_events (item_id, seq)",
    ],
  },
  {
    id: "drive_0008_trash",
    statements: [
      "ALTER TABLE items ADD COLUMN trash_root text REFERENCES items(id) ON DELETE SET NULL",
      "UPDATE items SET trash_root = id WHERE trashed_at IS NOT NULL",
      "ALTER TABLE items ADD CONSTRAINT items_trash_root_marked CHECK ((trash_root IS NULL) = (trashed_at IS NULL))",
      "CREATE INDEX items_trash_root ON items (trash_root) WHERE trash_root IS NOT NULL",
      "CREATE INDEX items_trashed_roots ON items (trashed_at) WHERE trash_root IS NOT NULL",
    ],
  },
  {
    id: "drive_0009_search",
    statements: [
      `CREATE TABLE search_documents (
        item_id text PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
        version integer NOT NULL,
        title text NOT NULL,
        body text NOT NULL,
        document tsvector NOT NULL,
        indexed_at timestamptz NOT NULL DEFAULT now()
      )`,
      "CREATE INDEX search_documents_document ON search_documents USING gin (document)",
    ],
  },
  {
    id: "drive_0010_holds",
    statements: [
      `CREATE TABLE holds (
        id text PRIMARY KEY,
        name text NOT NULL,
        note text,
        target_kind text NOT NULL CHECK (target_kind IN ('person', 'folder')),
        target_id text NOT NULL,
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        released_by text REFERENCES people(id),
        released_at timestamptz
      )`,
      "CREATE INDEX holds_active_target ON holds (target_kind, target_id) WHERE released_at IS NULL",
    ],
  },
  {
    id: "drive_0011_manager_org",
    statements: ["ALTER TABLE people ADD COLUMN manager_org_id text"],
  },
  {
    id: "drive_0012_comments",
    statements: [
      `CREATE TABLE comments (
        id text PRIMARY KEY,
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        parent_id text REFERENCES comments(id) ON DELETE CASCADE,
        author_id text NOT NULL REFERENCES people(id),
        body text,
        version integer NOT NULL,
        anchor jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CHECK ((body IS NULL) = (deleted_at IS NOT NULL))
      )`,
      "CREATE INDEX comments_item ON comments (item_id, created_at)",
    ],
  },
  {
    id: "drive_0013_version_made_by",
    statements: [
      "ALTER TABLE versions ADD COLUMN made_by text NOT NULL DEFAULT 'person' CHECK (made_by IN ('person', 'ai'))",
      "ALTER TABLE versions ADD COLUMN made_by_model text CHECK (made_by_model IS NULL OR length(made_by_model) BETWEEN 1 AND 120)",
      "ALTER TABLE versions ADD CONSTRAINT versions_made_by_model CHECK ((made_by = 'ai') = (made_by_model IS NOT NULL))",
    ],
  },
  {
    id: "drive_0014_artifact_shared_data",
    statements: [
      `CREATE TABLE artifact_shared_data (
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        key text NOT NULL CHECK (length(key) BETWEEN 1 AND 128),
        value text NOT NULL,
        size integer NOT NULL CHECK (size >= 0),
        updated_by text NOT NULL REFERENCES people(id),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, key)
      )`,
    ],
  },
  {
    id: "drive_0015_people_picture",
    statements: ["ALTER TABLE people ADD COLUMN picture text"],
  },
  {
    id: "drive_0016_company_grants",
    statements: [
      "ALTER TABLE grants DROP CONSTRAINT IF EXISTS grants_principal_kind_check",
      "ALTER TABLE grants ADD CONSTRAINT grants_principal_kind_check CHECK (principal_kind IN ('person', 'group', 'company'))",
      "ALTER TABLE grants ADD CONSTRAINT grants_company_principal CHECK (principal_kind <> 'company' OR principal_id = 'everyone')",
    ],
  },
  {
    id: "drive_0017_apps",
    statements: [
      `CREATE TABLE app_clients (
        id text PRIMARY KEY,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
        redirect_uris jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE app_grants (
        id text PRIMARY KEY,
        client_id text NOT NULL REFERENCES app_clients(id) ON DELETE CASCADE,
        person_id text NOT NULL REFERENCES people(id),
        scopes text[] NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz
      )`,
      "CREATE INDEX app_grants_person ON app_grants (person_id) WHERE revoked_at IS NULL",
      "CREATE INDEX app_grants_client ON app_grants (client_id)",
      `CREATE TABLE app_codes (
        hash text PRIMARY KEY,
        client_id text NOT NULL REFERENCES app_clients(id) ON DELETE CASCADE,
        person_id text NOT NULL REFERENCES people(id),
        redirect_uri text NOT NULL,
        challenge text NOT NULL,
        scopes text[] NOT NULL,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        grant_id text REFERENCES app_grants(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE app_tokens (
        hash text PRIMARY KEY,
        grant_id text NOT NULL REFERENCES app_grants(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
        expires_at timestamptz NOT NULL,
        replaced_at timestamptz
      )`,
      "CREATE INDEX app_tokens_grant ON app_tokens (grant_id)",
    ],
  },
  {
    id: "drive_0018_company_agents",
    statements: [
      "ALTER TABLE people ADD COLUMN is_agent boolean NOT NULL DEFAULT false",
      "ALTER TABLE people ADD COLUMN agent_configured_by_org text",
      "ALTER TABLE people ADD COLUMN agent_configured_by text REFERENCES people(id)",
      "ALTER TABLE people ADD CONSTRAINT people_agent_configurer CHECK (is_agent OR agent_configured_by IS NULL)",
    ],
  },
  {
    id: "drive_0019_app_writes",
    statements: [
      `CREATE TABLE app_write_requests (
        id text PRIMARY KEY,
        person_id text NOT NULL REFERENCES people(id),
        client_id text NOT NULL REFERENCES app_clients(id) ON DELETE CASCADE,
        digest text NOT NULL,
        summary jsonb NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'allowed', 'denied', 'used')),
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        decided_at timestamptz
      )`,
      "CREATE INDEX app_write_requests_person ON app_write_requests (person_id, created_at)",
      `CREATE TABLE app_write_rules (
        person_id text NOT NULL REFERENCES people(id),
        client_id text NOT NULL REFERENCES app_clients(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (person_id, client_id)
      )`,
    ],
  },
  {
    id: "drive_0020_pages_status",
    statements: [
      "ALTER TABLE items DROP CONSTRAINT IF EXISTS items_kind_check",
      "ALTER TABLE items ADD CONSTRAINT items_kind_check CHECK (kind IN ('folder', 'conversation', 'artifact', 'project', 'file', 'page'))",
      "ALTER TABLE items ADD COLUMN status text CHECK (status IN ('draft', 'in-review', 'decided', 'delivered', 'closed'))",
      "ALTER TABLE items ADD COLUMN status_label text CHECK (length(status_label) BETWEEN 1 AND 80)",
      "ALTER TABLE items ADD CONSTRAINT items_status_label CHECK ((status IS NULL) = (status_label IS NULL))",
      "ALTER TABLE items ADD COLUMN address text CHECK (length(address) BETWEEN 1 AND 200)",
      "ALTER TABLE items ADD CONSTRAINT items_page_address CHECK ((kind = 'page') = (address IS NOT NULL))",
      "CREATE INDEX items_page_folder_address ON items (parent_id, address) WHERE kind = 'page' AND trashed_at IS NULL",
      "CREATE INDEX items_page_root_address ON items (owner_id, address) WHERE kind = 'page' AND parent_id IS NULL AND trashed_at IS NULL",
      `CREATE TABLE item_status_changes (
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        seq integer NOT NULL,
        status text NOT NULL CHECK (status IN ('draft', 'in-review', 'decided', 'delivered', 'closed')),
        label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
        previous text CHECK (previous IN ('draft', 'in-review', 'decided', 'delivered', 'closed')),
        reopened boolean NOT NULL DEFAULT false,
        changed_by text NOT NULL REFERENCES people(id),
        changed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, seq)
      )`,
    ],
  },
  {
    id: "drive_0021_screens",
    statements: [
      "ALTER TABLE items DROP CONSTRAINT IF EXISTS items_kind_check",
      "ALTER TABLE items ADD CONSTRAINT items_kind_check CHECK (kind IN ('folder', 'conversation', 'artifact', 'project', 'file', 'page', 'screens'))",
      `CREATE TABLE screens_files (
        item_id text PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
        proposal_of text REFERENCES items(id) ON DELETE CASCADE,
        head_html text NOT NULL DEFAULT '',
        sections jsonb NOT NULL DEFAULT '[]',
        next_number integer NOT NULL DEFAULT 1 CHECK (next_number > 0),
        CHECK (proposal_of IS NULL OR proposal_of <> item_id)
      )`,
      "CREATE INDEX screens_files_proposal_of ON screens_files (proposal_of) WHERE proposal_of IS NOT NULL",
      `CREATE TABLE screens (
        id text PRIMARY KEY,
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        key text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9-]*$' AND length(key) <= 120),
        number integer NOT NULL CHECK (number > 0),
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
        section text NOT NULL,
        position double precision NOT NULL,
        route text,
        variant_of text,
        replaces text,
        official_version integer,
        latest_version integer NOT NULL DEFAULT 0,
        born_in text REFERENCES items(id) ON DELETE CASCADE,
        archived_at timestamptz,
        archived_by text REFERENCES people(id),
        archived_reason text,
        replaced_by text,
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (file_id, key),
        UNIQUE (file_id, number),
        CHECK (official_version IS NULL OR official_version BETWEEN 1 AND latest_version)
      )`,
      `CREATE TABLE screen_versions (
        screen_id text NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
        number integer NOT NULL CHECK (number > 0),
        proposal_id text REFERENCES items(id) ON DELETE CASCADE,
        html_sha256 text NOT NULL REFERENCES blobs(sha256),
        shot_sha256 text REFERENCES blobs(sha256),
        width integer NOT NULL CHECK (width > 0),
        height integer NOT NULL CHECK (height > 0),
        parts jsonb NOT NULL DEFAULT '{}',
        author_id text NOT NULL REFERENCES people(id),
        made_by text NOT NULL DEFAULT 'person' CHECK (made_by IN ('person', 'ai')),
        made_by_model text CHECK (made_by_model IS NULL OR length(made_by_model) BETWEEN 1 AND 120),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (screen_id, number),
        CHECK ((made_by = 'ai') = (made_by_model IS NOT NULL))
      )`,
      "CREATE INDEX screen_versions_html ON screen_versions (html_sha256)",
      "CREATE INDEX screen_versions_shot ON screen_versions (shot_sha256) WHERE shot_sha256 IS NOT NULL",
      "CREATE INDEX screen_versions_proposal ON screen_versions (proposal_id) WHERE proposal_id IS NOT NULL",
    ],
  },
  {
    id: "drive_0022_screen_proposals",
    statements: [
      "ALTER TABLE screens_files ADD COLUMN proposal_key text CHECK (proposal_key IS NULL OR (proposal_key ~ '^[a-z0-9][a-z0-9-]*$' AND length(proposal_key) <= 120))",
      "ALTER TABLE screens_files ADD CONSTRAINT screens_files_proposal_key CHECK ((proposal_of IS NULL) = (proposal_key IS NULL))",
      "CREATE UNIQUE INDEX screens_files_proposal_keys ON screens_files (proposal_of, proposal_key) WHERE proposal_of IS NOT NULL",
      `CREATE TABLE screen_approvals (
        proposal_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        screen_id text NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
        version integer NOT NULL CHECK (version > 0),
        replaced_version integer,
        retired text,
        approved_by text NOT NULL REFERENCES people(id),
        approved_at timestamptz NOT NULL DEFAULT now(),
        reason text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 280),
        PRIMARY KEY (proposal_id, screen_id)
      )`,
      "CREATE INDEX screen_approvals_screen ON screen_approvals (screen_id)",
    ],
  },
  {
    id: "drive_0023_screen_parts_links",
    statements: [
      `CREATE TABLE screen_parts (
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]*$' AND length(name) <= 120),
        number integer NOT NULL CHECK (number > 0),
        html_sha256 text NOT NULL REFERENCES blobs(sha256),
        note text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
        author_id text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (file_id, name, number)
      )`,
      "CREATE INDEX screen_parts_html ON screen_parts (html_sha256)",
      `CREATE TABLE screen_links (
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        from_key text NOT NULL,
        el text NOT NULL DEFAULT '',
        to_key text NOT NULL,
        label text CHECK (label IS NULL OR length(label) BETWEEN 1 AND 200),
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (file_id, from_key, el, to_key)
      )`,
      `CREATE TABLE screen_stickies (
        id text PRIMARY KEY,
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        text text NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
        color text NOT NULL CHECK (color IN ('yellow', 'pink', 'green', 'blue')),
        section text,
        x integer NOT NULL,
        y integer NOT NULL,
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_by text REFERENCES people(id),
        updated_at timestamptz
      )`,
      "CREATE INDEX screen_stickies_file ON screen_stickies (file_id)",
    ],
  },
  {
    id: "drive_0024_item_aliases",
    statements: [
      `CREATE TABLE item_aliases (
        alias text PRIMARY KEY CHECK (alias ~ '^[a-z][a-z0-9-]*:[A-Za-z0-9._~-]+$' AND length(alias) <= 200),
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        source_owner text CHECK (length(source_owner) <= 100),
        source_seat text CHECK (length(source_seat) <= 200),
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      "CREATE INDEX item_aliases_item ON item_aliases (item_id)",
      `CREATE TABLE item_import_refs (
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        ref text NOT NULL CHECK (length(ref) BETWEEN 1 AND 100),
        PRIMARY KEY (item_id, ref)
      )`,
    ],
  },
  {
    id: "drive_0025_comment_pieces",
    statements: [
      "ALTER TABLE comments ADD COLUMN kind text NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'note'))",
      "ALTER TABLE comments ADD COLUMN category text CHECK (category IS NULL OR length(category) BETWEEN 1 AND 40)",
      "ALTER TABLE comments ADD COLUMN resolved_at timestamptz",
      "ALTER TABLE comments ADD COLUMN resolved_by text REFERENCES people(id)",
      "ALTER TABLE comments ADD CONSTRAINT comments_resolved CHECK ((resolved_at IS NULL) = (resolved_by IS NULL))",
      "ALTER TABLE comments ADD COLUMN made_by text NOT NULL DEFAULT 'person' CHECK (made_by IN ('person', 'ai'))",
      `CREATE TABLE comment_mentions (
        comment_id text NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
        person_id text NOT NULL REFERENCES people(id),
        PRIMARY KEY (comment_id, person_id)
      )`,
      "CREATE INDEX comment_mentions_person ON comment_mentions (person_id)",
    ],
  },
  {
    id: "drive_0026_screenbook_imports",
    statements: [
      "ALTER TABLE screen_versions ADD COLUMN legacy_author text CHECK (legacy_author IS NULL OR length(legacy_author) BETWEEN 1 AND 200)",
      "ALTER TABLE comments ADD COLUMN legacy_author text CHECK (legacy_author IS NULL OR length(legacy_author) BETWEEN 1 AND 200)",
      `CREATE TABLE screenbook_imports (
        product text PRIMARY KEY CHECK (product ~ '^[a-z0-9][a-z0-9-]*$'),
        folder_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        imported_by text NOT NULL REFERENCES people(id),
        imported_at timestamptz NOT NULL DEFAULT now(),
        report jsonb NOT NULL
      )`,
    ],
  },
  {
    id: "drive_0027_screen_live",
    statements: [
      "CREATE SEQUENCE screen_live_seq",
      `CREATE UNLOGGED TABLE screen_live (
        file_id text NOT NULL,
        client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 64),
        person_id text NOT NULL,
        kind text NOT NULL CHECK (kind IN ('person', 'agent')),
        state jsonb NOT NULL,
        seq bigint NOT NULL,
        seen_at timestamptz NOT NULL DEFAULT now(),
        gone boolean NOT NULL DEFAULT false,
        PRIMARY KEY (file_id, client_id)
      )`,
      "CREATE INDEX screen_live_file_seq ON screen_live (file_id, seq)",
      "CREATE INDEX screen_live_seen ON screen_live (seen_at)",
    ],
  },
  {
    id: "drive_0028_screen_guides",
    statements: [
      `CREATE TABLE screen_guide_versions (
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        number integer NOT NULL CHECK (number > 0),
        text text CHECK (text IS NULL OR length(text) <= 12000),
        change text CHECK (change IS NULL OR length(change) BETWEEN 1 AND 200),
        author_id text NOT NULL REFERENCES people(id),
        legacy_author text CHECK (legacy_author IS NULL OR length(legacy_author) BETWEEN 1 AND 200),
        made_by text NOT NULL DEFAULT 'person' CHECK (made_by IN ('person', 'ai')),
        made_by_model text CHECK (made_by_model IS NULL OR length(made_by_model) BETWEEN 1 AND 120),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (file_id, number),
        CHECK ((made_by = 'ai') = (made_by_model IS NOT NULL))
      )`,
    ],
  },
  {
    id: "drive_0029_screen_pages_boards",
    statements: [
      `CREATE TABLE screen_pages (
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        key text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9-]*$' AND length(key) <= 120),
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
        kind text NOT NULL DEFAULT 'screens' CHECK (kind IN ('screens', 'board')),
        position integer NOT NULL,
        sections jsonb NOT NULL DEFAULT '[]',
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        deleted_by text REFERENCES people(id),
        PRIMARY KEY (file_id, key)
      )`,
      `CREATE TABLE screen_boards (
        file_id text NOT NULL,
        page_key text NOT NULL,
        rev integer NOT NULL DEFAULT 0 CHECK (rev >= 0),
        items jsonb NOT NULL DEFAULT '{}',
        updated_by text REFERENCES people(id),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (file_id, page_key),
        FOREIGN KEY (file_id, page_key) REFERENCES screen_pages (file_id, key) ON DELETE CASCADE
      )`,
    ],
  },
  {
    id: "drive_0030_screen_shots",
    statements: [
      "ALTER TABLE screen_versions ADD COLUMN thumb_sha256 text REFERENCES blobs(sha256)",
      "ALTER TABLE screen_versions ADD COLUMN shot_key text CHECK (shot_key IS NULL OR shot_key ~ '^[a-f0-9]{64}$')",
      "CREATE INDEX screen_versions_thumb ON screen_versions (thumb_sha256) WHERE thumb_sha256 IS NOT NULL",
    ],
  },
  {
    id: "drive_0031_comment_edits_images",
    statements: [
      "ALTER TABLE comments ADD COLUMN edited_at timestamptz",
      `CREATE TABLE comment_images (
        comment_id text NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
        position integer NOT NULL CHECK (position BETWEEN 0 AND 3),
        sha256 text NOT NULL REFERENCES blobs(sha256),
        media_type text NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
        PRIMARY KEY (comment_id, position)
      )`,
      "CREATE INDEX comment_images_blob ON comment_images (sha256)",
    ],
  },
  {
    id: "drive_0032_screen_kept_parts",
    statements: ["ALTER TABLE screen_versions ADD COLUMN kept_parts jsonb NOT NULL DEFAULT '{}'"],
  },
  {
    id: "drive_0033_screen_board_images",
    statements: [
      `CREATE TABLE screen_board_images (
        file_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        file text NOT NULL CHECK (file ~ '^[a-f0-9]{32}\\.(png|jpg|webp|gif)$'),
        page_key text NOT NULL,
        sha256 text NOT NULL REFERENCES blobs(sha256),
        media_type text NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
        size integer NOT NULL CHECK (size > 0),
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (file_id, file)
      )`,
      "CREATE INDEX screen_board_images_blob ON screen_board_images (sha256)",
    ],
  },
  {
    id: "drive_0034_agent_folder",
    statements: [
      "ALTER TABLE people ADD COLUMN agent_folder_id text",
      "ALTER TABLE people ADD CONSTRAINT people_agent_folder CHECK (is_agent OR agent_folder_id IS NULL)",
      "DELETE FROM grants WHERE principal_kind = 'person' AND principal_id IN (SELECT id FROM people WHERE is_agent)",
    ],
  },
  {
    id: "drive_0035_document_rooms",
    statements: [
      `CREATE TABLE document_rooms (
        item_id text PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
        identity text NOT NULL,
        state bytea NOT NULL,
        base_version integer NOT NULL CHECK (base_version > 0),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    id: "drive_0036_document_room_files",
    statements: [
      `CREATE TABLE document_room_files (
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        file_id text NOT NULL CHECK (file_id ~ '^file_[0-9a-z]{16}$'),
        sha256 text NOT NULL REFERENCES blobs(sha256),
        size integer NOT NULL CHECK (size > 0),
        media_type text NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
        name text NOT NULL,
        created_by text NOT NULL REFERENCES people(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, file_id)
      )`,
      "CREATE INDEX document_room_files_blob ON document_room_files (sha256)",
    ],
  },
  {
    id: "drive_0037_item_pins_and_open_events",
    statements: [
      `CREATE TABLE item_pins (
        person_id text NOT NULL REFERENCES people(id),
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        pinned_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (person_id, item_id)
      )`,
      "CREATE INDEX item_pins_item ON item_pins (item_id)",
      `CREATE TABLE item_open_events (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        person_id text NOT NULL REFERENCES people(id),
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        opened_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (person_id, item_id, opened_at)
      )`,
      "CREATE INDEX item_open_events_item ON item_open_events (item_id)",
      "CREATE INDEX item_open_events_recent ON item_open_events (person_id, opened_at DESC)",
    ],
  },
  {
    id: "drive_0038_version_frame_changes",
    statements: ["ALTER TABLE versions ADD COLUMN frame_changes jsonb"],
  },
  {
    id: "drive_0039_design_frame_pictures",
    statements: [
      `CREATE TABLE design_frame_pictures (
        item_id text NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        picture_key text NOT NULL,
        sha256 text NOT NULL REFERENCES blobs(sha256),
        created_at timestamptz NOT NULL DEFAULT now(),
        used_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, picture_key)
      )`,
      "CREATE INDEX design_frame_pictures_blob ON design_frame_pictures (sha256)",
      "CREATE INDEX design_frame_pictures_used ON design_frame_pictures (used_at)",
    ],
  },
];
