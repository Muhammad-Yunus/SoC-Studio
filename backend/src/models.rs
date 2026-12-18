use diesel::prelude::*;
use serde::{Deserialize, Serialize};

use crate::schema::{build_jobs, build_logs, pin_mappings, projects, schematic_blocks, schematic_nets};

#[derive(Queryable, Selectable, Serialize, Deserialize, Debug, Clone)]
#[diesel(table_name = projects)]
pub struct Project {
    pub id: i32,
    pub name: String,
    pub slug: String,
    pub target_board: String,
    pub target_fpga: String,
    pub sys_clk_hz: i32,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Insertable, Deserialize, Debug)]
#[diesel(table_name = projects)]
pub struct NewProject {
    pub name: String,
    pub slug: String,
    pub target_board: String,
    pub target_fpga: String,
    pub sys_clk_hz: i32,
}

#[derive(Queryable, Selectable, Insertable, Serialize, Deserialize, Debug, Clone)]
#[diesel(table_name = schematic_blocks)]
pub struct SchematicBlockRow {
    pub id: String,
    pub project_id: i32,
    pub block_type: String,
    pub category: String,
    pub header_color: String,
    pub title: String,
    pub instance_name: String,
    pub subtitle: Option<String>,
    pub badge_text: Option<String>,
    pub body_lines_json: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub properties_json: String,
    pub ports_json: String,
}

#[derive(Queryable, Selectable, Insertable, Serialize, Deserialize, Debug, Clone)]
#[diesel(table_name = schematic_nets)]
pub struct SchematicNetRow {
    pub id: String,
    pub project_id: i32,
    pub name: String,
    pub net_type: String,
    pub from_block_id: String,
    pub from_port_id: String,
    pub to_block_id: String,
    pub to_port_id: String,
}

#[derive(Queryable, Selectable, Insertable, Serialize, Deserialize, Debug, Clone)]
#[diesel(table_name = pin_mappings)]
pub struct PinMappingRow {
    pub id: String,
    pub project_id: i32,
    pub block_id: String,
    pub signal_name: String,
    pub pin_label: String,
    pub gpio_name: String,
    pub package_pin: String,
    pub io_standard: String,
    pub direction: String,
    pub side: String,
    pub board_y: i32,
    pub icon_kind: String,
}

#[derive(Queryable, Selectable, Serialize, Deserialize, Debug)]
#[diesel(table_name = build_jobs)]
pub struct BuildJobRow {
    pub id: i32,
    pub project_id: i32,
    pub mode: String,
    pub status: String,
    pub simulated: i32,
    pub created_at: String,
}

#[derive(Insertable, Debug)]
#[diesel(table_name = build_jobs)]
pub struct NewBuildJob {
    pub project_id: i32,
    pub mode: String,
    pub status: String,
    pub simulated: i32,
}

#[derive(Queryable, Selectable, Serialize, Deserialize, Debug)]
#[diesel(table_name = build_logs)]
pub struct BuildLogRow {
    pub id: i32,
    pub job_id: i32,
    pub stream: String,
    pub message: String,
    pub created_at: String,
}

#[derive(Insertable, Debug)]
#[diesel(table_name = build_logs)]
pub struct NewBuildLog {
    pub job_id: i32,
    pub stream: String,
    pub message: String,
}
