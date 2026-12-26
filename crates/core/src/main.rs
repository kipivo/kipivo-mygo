mod git;
mod paths;
mod sandbox;
mod structure;

use std::env;
use std::process::ExitCode;

const VERSION: &str = concat!("kipivo-core ", env!("CARGO_PKG_VERSION"));

fn usage() -> &'static str {
    "Usage:\n  kipivo-core --version\n  kipivo-core exec --root <dir> [--cwd <dir>] [--scratch <dir>] [--allow-write] [--allow-net] -- <cmd> [args...]\n  kipivo-core git-status --root <dir>\n  kipivo-core git-summary --root <dir>\n  kipivo-core git-task --root <dir> [--base <oid> | <checkout> <task-id> [--clean | --outputs]]\n  kipivo-core git-log --root <dir>\n  kipivo-core git-commit --root <dir> <short-commit-id>\n  kipivo-core git-inspect --root <dir> <relative-file>\n  kipivo-core outline --root <dir> [--max-bytes <n>] <relative-file>\n  kipivo-core map --root <dir> [--path <subdir>] [--max-files <n>] [--max-bytes <n>]"
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some((cmd, rest)) = args.split_first() else {
        eprintln!("{}", usage());
        return ExitCode::from(2);
    };

    let result = match cmd.as_str() {
        "--version" | "-V" => {
            println!("{VERSION}");
            Ok(())
        }
        "exec" => sandbox::parse_exec_args(rest).and_then(sandbox::run_exec),
        "git-status" | "git-summary" | "git-task" | "git-log" | "git-commit" | "git-inspect" => {
            git::run(cmd, rest)
        }
        "outline" => structure::run_outline(rest).map(|out| print!("{out}")),
        "map" => structure::run_map(rest).map(|out| print!("{out}")),
        _ => Err(usage().to_string()),
    };

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("kipivo-core: {message}");
            ExitCode::from(1)
        }
    }
}
