mod models;
mod schema;
mod security;

use axum::{
    extract::{Path as AxumPath, State},
    http::{HeaderValue, Method, StatusCode},
    routing::{get, post},
    Json, Router,
};
use diesel::connection::SimpleConnection;
use diesel::prelude::*;
use diesel::r2d2::{ConnectionManager, CustomizeConnection, Pool};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::CorsLayer;

use models::{NewProject, PinMappingRow, Project, SchematicBlockRow, SchematicNetRow};
use schema::{pin_mappings, projects, schematic_blocks, schematic_nets};
use security::{resolve_sandboxed_path, run_safe_command, validate_identifier};

type DbPool = Pool<ConnectionManager<SqliteConnection>>;

#[derive(Debug)]
struct SqlitePragmas;

impl CustomizeConnection<SqliteConnection, diesel::r2d2::Error> for SqlitePragmas {
    fn on_acquire(&self, conn: &mut SqliteConnection) -> Result<(), diesel::r2d2::Error> {
        conn.batch_execute("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
            .map_err(diesel::r2d2::Error::QueryError)
    }
}

#[derive(Clone)]
struct AppState {
    pool: DbPool,
    workspace_dir: PathBuf,
}

#[derive(Deserialize)]
struct CreateProjectReq {
    name: String,
    target_board: Option<String>,
    target_fpga: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct CanvasPayload {
    blocks: Vec<SchematicBlockRow>,
    nets: Vec<SchematicNetRow>,
    #[serde(rename = "pinMappings")]
    pin_mappings: Vec<PinMappingRow>,
}

#[derive(Serialize)]
struct DepStatus {
    id: String,
    name: String,
    available: bool,
    version: Option<String>,
}

async fn list_projects_handler(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Project>>, (StatusCode, String)> {
    let mut conn = state
        .pool
        .get()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let rows = projects::table
        .order(projects::id.asc())
        .load::<Project>(&mut conn)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(rows))
}

async fn create_project_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateProjectReq>,
) -> Result<(StatusCode, Json<Project>), (StatusCode, String)> {
    let safe_slug = validate_identifier(&req.name, "project name")
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let mut conn = state
        .pool
        .get()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let new_proj = NewProject {
        name: safe_slug.clone(),
        slug: safe_slug,
        target_board: req
            .target_board
            .unwrap_or_else(|| "Sipeed Tang Nano 9K".to_string()),
        target_fpga: req.target_fpga.unwrap_or_else(|| "GW1NR-9C".to_string()),
        sys_clk_hz: 27_000_000,
    };

    let inserted = diesel::insert_into(projects::table)
        .values(&new_proj)
        .returning(Project::as_returning())
        .get_result(&mut conn)
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;

    Ok((StatusCode::CREATED, Json(inserted)))
}

async fn get_canvas_handler(
    State(state): State<Arc<AppState>>,
    AxumPath(project_id): AxumPath<i32>,
) -> Result<Json<CanvasPayload>, (StatusCode, String)> {
    let mut conn = state
        .pool
        .get()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let blocks = schematic_blocks::table
        .filter(schematic_blocks::project_id.eq(project_id))
        .load::<SchematicBlockRow>(&mut conn)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let nets = schematic_nets::table
        .filter(schematic_nets::project_id.eq(project_id))
        .load::<SchematicNetRow>(&mut conn)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let pins = pin_mappings::table
        .filter(pin_mappings::project_id.eq(project_id))
        .load::<PinMappingRow>(&mut conn)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(CanvasPayload {
        blocks,
        nets,
        pin_mappings: pins,
    }))
}

async fn save_canvas_handler(
    State(state): State<Arc<AppState>>,
    AxumPath(project_id): AxumPath<i32>,
    Json(payload): Json<CanvasPayload>,
) -> Result<StatusCode, (StatusCode, String)> {
    for b in &payload.blocks {
        validate_identifier(&b.id, "block id").map_err(|e| (StatusCode::BAD_REQUEST, e))?;
        validate_identifier(&b.instance_name, "instance name")
            .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    }

    let mut conn = state
        .pool
        .get()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    conn.transaction::<_, diesel::result::Error, _>(|conn| {
        diesel::delete(schematic_blocks::table.filter(schematic_blocks::project_id.eq(project_id)))
            .execute(conn)?;
        diesel::delete(schematic_nets::table.filter(schematic_nets::project_id.eq(project_id)))
            .execute(conn)?;
        diesel::delete(pin_mappings::table.filter(pin_mappings::project_id.eq(project_id)))
            .execute(conn)?;

        if !payload.blocks.is_empty() {
            diesel::insert_into(schematic_blocks::table)
                .values(&payload.blocks)
                .execute(conn)?;
        }
        if !payload.nets.is_empty() {
            diesel::insert_into(schematic_nets::table)
                .values(&payload.nets)
                .execute(conn)?;
        }
        if !payload.pin_mappings.is_empty() {
            diesel::insert_into(pin_mappings::table)
                .values(&payload.pin_mappings)
                .execute(conn)?;
        }
        Ok(())
    })
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(StatusCode::OK)
}

async fn generate_handler(
    State(state): State<Arc<AppState>>,
    AxumPath(project_id): AxumPath<i32>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let mut conn = state
        .pool
        .get()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let proj = projects::table
        .find(project_id)
        .first::<Project>(&mut conn)
        .map_err(|e| (StatusCode::NOT_FOUND, e.to_string()))?;

    let safe_slug = validate_identifier(&proj.slug, "slug")
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let out_path = resolve_sandboxed_path(
        &state.workspace_dir,
        &format!("{}/target_tang_nano_9k.py", safe_slug),
    )
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let script = format!(
        "# Generated by SoC Studio Rust/Diesel Backend\n# Project: {}\n",
        safe_slug
    );
    std::fs::write(&out_path, script)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(serde_json::json!({
        "ok": true,
        "generated_file": out_path.to_string_lossy()
    })))
}

async fn build_handler(
    State(state): State<Arc<AppState>>,
    AxumPath(project_id): AxumPath<i32>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let mut conn = state
        .pool
        .get()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let proj = projects::table
        .find(project_id)
        .first::<Project>(&mut conn)
        .map_err(|e| (StatusCode::NOT_FOUND, e.to_string()))?;

    let safe_slug = validate_identifier(&proj.slug, "slug")
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let script_path = resolve_sandboxed_path(
        &state.workspace_dir,
        &format!("{}/target_tang_nano_9k.py", safe_slug),
    )
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let result = run_safe_command(
        "python3",
        &[script_path.to_string_lossy().as_ref(), "--build"],
        script_path.parent(),
    );

    Ok(Json(serde_json::json!({
        "status": if result.is_ok() { "succeeded" } else { "simulated_or_missing_toolchain" },
        "output": result.unwrap_or_else(|e| e)
    })))
}

async fn check_deps_handler() -> Json<Vec<DepStatus>> {
    let checks = [
        ("python3", "Python 3", "python3", vec!["--version"]),
        ("yosys", "Yosys", "yosys", vec!["-V"]),
        ("nextpnr-gowin", "nextpnr-gowin", "nextpnr-gowin", vec!["--version"]),
        ("openfpgaloader", "openFPGALoader", "openFPGALoader", vec!["--Version"]),
        ("riscv-gcc", "RISC-V GCC", "riscv64-unknown-elf-gcc", vec!["--version"]),
        ("bitbake", "Yocto BitBake", "bitbake", vec!["--version"]),
    ];

    let results = checks
        .iter()
        .map(|(id, name, cmd, args)| match run_safe_command(cmd, args, None) {
            Ok(out) => DepStatus {
                id: (*id).to_string(),
                name: (*name).to_string(),
                available: true,
                version: out.lines().next().map(|s| s.to_string()),
            },
            Err(_) => DepStatus {
                id: (*id).to_string(),
                name: (*name).to_string(),
                available: false,
                version: None,
            },
        })
        .collect();

    Json(results)
}

#[tokio::main]
async fn main() {
    let workspace_dir = PathBuf::from(".workspace");
    std::fs::create_dir_all(&workspace_dir).expect("create workspace dir");

    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| ".workspace/embedded_creator.db".to_string());
    let manager = ConnectionManager::<SqliteConnection>::new(db_url);
    let pool = Pool::builder()
        .connection_customizer(Box::new(SqlitePragmas))
        .build(manager)
        .expect("Failed to create SQLite pool");

    let state = Arc::new(AppState {
        pool,
        workspace_dir,
    });

    let allowed_origin = std::env::var("FRONTEND_ORIGIN")
        .unwrap_or_else(|_| "http://127.0.0.1:3000".to_string())
        .parse::<HeaderValue>()
        .expect("valid origin header");

    let cors = CorsLayer::new()
        .allow_origin(allowed_origin)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
        .allow_headers([axum::http::header::CONTENT_TYPE]);

    let app = Router::new()
        .route("/api/system/check-deps", get(check_deps_handler))
        .route("/api/projects", get(list_projects_handler).post(create_project_handler))
        .route("/api/projects/:id/canvas", get(get_canvas_handler).put(save_canvas_handler))
        .route("/api/projects/:id/generate", post(generate_handler))
        .route("/api/projects/:id/build", post(build_handler))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], 8080));
    println!("SoC Studio Rust/Diesel API bound to http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
