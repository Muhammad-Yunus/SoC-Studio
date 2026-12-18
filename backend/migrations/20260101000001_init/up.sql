PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    target_board TEXT NOT NULL,
    target_fpga TEXT NOT NULL,
    sys_clk_hz INTEGER NOT NULL DEFAULT 27000000,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS schematic_blocks (
    id TEXT NOT NULL,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    block_type TEXT NOT NULL,
    category TEXT NOT NULL,
    header_color TEXT NOT NULL,
    title TEXT NOT NULL,
    instance_name TEXT NOT NULL,
    subtitle TEXT,
    badge_text TEXT,
    body_lines_json TEXT,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    properties_json TEXT NOT NULL,
    ports_json TEXT NOT NULL,
    PRIMARY KEY (project_id, id)
);

CREATE TABLE IF NOT EXISTS schematic_nets (
    id TEXT NOT NULL,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    net_type TEXT NOT NULL,
    from_block_id TEXT NOT NULL,
    from_port_id TEXT NOT NULL,
    to_block_id TEXT NOT NULL,
    to_port_id TEXT NOT NULL,
    PRIMARY KEY (project_id, id)
);

CREATE TABLE IF NOT EXISTS pin_mappings (
    id TEXT NOT NULL,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    block_id TEXT NOT NULL,
    signal_name TEXT NOT NULL,
    pin_label TEXT NOT NULL,
    gpio_name TEXT NOT NULL,
    package_pin TEXT NOT NULL,
    io_standard TEXT NOT NULL,
    direction TEXT NOT NULL,
    side TEXT NOT NULL,
    board_y INTEGER NOT NULL,
    icon_kind TEXT NOT NULL,
    PRIMARY KEY (project_id, id)
);

CREATE TABLE IF NOT EXISTS build_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    simulated INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS build_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    job_id INTEGER NOT NULL REFERENCES build_jobs(id) ON DELETE CASCADE,
    stream TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
