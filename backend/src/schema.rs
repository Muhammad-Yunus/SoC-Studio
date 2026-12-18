// @generated automatically by Diesel CLI.

diesel::table! {
    projects (id) {
        id -> Integer,
        name -> Text,
        slug -> Text,
        target_board -> Text,
        target_fpga -> Text,
        sys_clk_hz -> Integer,
        created_at -> Text,
        updated_at -> Text,
    }
}

diesel::table! {
    schematic_blocks (project_id, id) {
        id -> Text,
        project_id -> Integer,
        block_type -> Text,
        category -> Text,
        header_color -> Text,
        title -> Text,
        instance_name -> Text,
        subtitle -> Nullable<Text>,
        badge_text -> Nullable<Text>,
        body_lines_json -> Nullable<Text>,
        x -> Integer,
        y -> Integer,
        width -> Integer,
        height -> Integer,
        properties_json -> Text,
        ports_json -> Text,
    }
}

diesel::table! {
    schematic_nets (project_id, id) {
        id -> Text,
        project_id -> Integer,
        name -> Text,
        net_type -> Text,
        from_block_id -> Text,
        from_port_id -> Text,
        to_block_id -> Text,
        to_port_id -> Text,
    }
}

diesel::table! {
    pin_mappings (project_id, id) {
        id -> Text,
        project_id -> Integer,
        block_id -> Text,
        signal_name -> Text,
        pin_label -> Text,
        gpio_name -> Text,
        package_pin -> Text,
        io_standard -> Text,
        direction -> Text,
        side -> Text,
        board_y -> Integer,
        icon_kind -> Text,
    }
}

diesel::table! {
    build_jobs (id) {
        id -> Integer,
        project_id -> Integer,
        mode -> Text,
        status -> Text,
        simulated -> Integer,
        created_at -> Text,
    }
}

diesel::table! {
    build_logs (id) {
        id -> Integer,
        job_id -> Integer,
        stream -> Text,
        message -> Text,
        created_at -> Text,
    }
}

diesel::joinable!(schematic_blocks -> projects (project_id));
diesel::joinable!(schematic_nets -> projects (project_id));
diesel::joinable!(pin_mappings -> projects (project_id));
diesel::joinable!(build_jobs -> projects (project_id));
diesel::joinable!(build_logs -> build_jobs (job_id));

diesel::allow_tables_to_appear_in_same_query!(
    projects,
    schematic_blocks,
    schematic_nets,
    pin_mappings,
    build_jobs,
    build_logs,
);
