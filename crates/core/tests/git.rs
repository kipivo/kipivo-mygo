use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use git2::{Repository, Signature};

struct Fixture(PathBuf);

impl Fixture {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("kipivo-git-{name}-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let fixture = Self(dir);
        Repository::init(fixture.root()).unwrap();
        fixture
    }

    fn root(&self) -> PathBuf {
        self.0.join("project with spaces")
    }

    fn write(&self, name: &str, contents: impl AsRef<[u8]>) {
        let path = self.root().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn commit(&self, names: &[&str]) {
        let repo = Repository::open(self.root()).unwrap();
        repo.config()
            .unwrap()
            .set_bool("core.autocrlf", false)
            .unwrap();
        let mut index = repo.index().unwrap();
        for name in names {
            index.add_path(Path::new(name)).unwrap();
        }
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let author = Signature::now("Example", "test@example.invalid").unwrap();
        repo.commit(Some("HEAD"), &author, &author, "fixture", &tree, &[])
            .unwrap();
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run(root: &Path, name: Option<&str>) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_kipivo-core"));
    cmd.env_clear()
        .arg(if name.is_some() {
            "git-inspect"
        } else {
            "git-status"
        })
        .arg("--root")
        .arg(root)
        .args(name);
    cmd.output().unwrap()
}

fn success(root: &Path, name: Option<&str>) -> Vec<u8> {
    let output = run(root, name);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(output.stderr.is_empty());
    output.stdout
}

fn rejected(root: &Path, name: Option<&str>) {
    let output = run(root, name);
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(!String::from_utf8_lossy(&output.stderr).contains("fixture contents"));
}

#[test]
fn reads_head_and_filters_untracked_files_without_a_git_executable() {
    let f = Fixture::new("status");
    let root = f.root();
    f.write("src/[1] 测试.txt", "fixture contents\r\n");
    f.write("old", "gone");
    f.write("clean", "same");
    f.write("target/tracked", "generated");
    f.write(".gitignore", "ignored\n");
    f.commit(&[
        "src/[1] 测试.txt",
        "old",
        "clean",
        "target/tracked",
        ".gitignore",
    ]);
    assert!(success(&root, None).is_empty());
    fs::remove_file(root.join("old")).unwrap();
    f.write("src/[1] 测试.txt", "new");
    f.write("-new", "worktree");
    for name in [
        "ignored",
        "secrets/id_rsa",
        ".env.test",
        "key.PEM",
        "key.Key",
        "vendor/src",
        "target/tracked",
        "dist/data",
        "nested/.cache/data",
        "node_modules/pkg/file",
    ] {
        f.write(name, "fixture contents");
        rejected(&root, Some(name));
    }
    assert_eq!(
        success(&root, None),
        " D old\0 M src/[1] 测试.txt\0?? -new\0".as_bytes()
    );
    assert_eq!(
        success(&root, Some("src/[1] 测试.txt")),
        b"worktree\0fixture contents\r\n"
    );
    assert_eq!(success(&root, Some("-new")), b"worktree\0");
    assert_eq!(success(&root, Some("old")), b"deleted\0gone");
    assert_eq!(fs::read(root.join(".gitignore")).unwrap(), b"ignored\n");
    for name in [
        "clean",
        "src/*",
        "../old",
        "src//old",
        "src/./old",
        ".git/config",
        "HEAD:clean",
        "",
    ] {
        rejected(&root, Some(name));
    }
}

#[test]
fn bounds_head_before_writing_any_output() {
    let f = Fixture::new("limits");
    f.write("nul-byte", b"x\0y");
    f.write("invalid", [0xff]);
    f.write("too-many", "\n".repeat(3501));
    f.write("too-large", vec![b'x'; 256 * 1024 + 1]);
    f.write("limit", vec![b'x'; 256 * 1024]);
    let files = ["nul-byte", "invalid", "too-many", "too-large", "limit"];
    f.commit(&files);
    for name in files {
        f.write(name, "new");
        if name == "limit" {
            assert_eq!(
                success(&f.root(), Some(name)).len(),
                b"worktree\0".len() + 256 * 1024
            );
        } else {
            rejected(&f.root(), Some(name));
        }
    }
}

#[test]
fn only_the_selected_worktree_is_eligible() {
    let f = Fixture::new("roots");
    f.write("src/data", "original");
    f.commit(&["src/data"]);
    rejected(&f.root().join("src"), None);
    let repo = Repository::open(f.root()).unwrap();
    let linked = f.0.join("linked");
    repo.worktree("review", &linked, None).unwrap();
    fs::write(linked.join("src/data"), "changed").unwrap();
    assert_eq!(success(&linked, None), b" M src/data\0");
    assert_eq!(success(&linked, Some("src/data")), b"worktree\0original");
    let redirected = f.0.join("redirected");
    fs::create_dir(&redirected).unwrap();
    fs::copy(linked.join(".git"), redirected.join(".git")).unwrap();
    rejected(&redirected, None);
    fs::write(
        redirected.join(".git"),
        format!("gitdir: {}\n", repo.path().display()),
    )
    .unwrap();
    rejected(&redirected, None);
    let bare = f.0.join("bare");
    Repository::init_bare(&bare).unwrap();
    rejected(&bare, None);
}

#[cfg(unix)]
#[test]
fn rejects_linked_files_and_metadata() {
    use std::os::unix::fs::symlink;

    let f = Fixture::new("links");
    let root = f.root();
    symlink(f.0.join("outside"), root.join("link")).unwrap();
    assert!(success(&root, None).is_empty());
    rejected(&root, Some("link"));
    fs::rename(root.join(".git"), f.0.join("metadata")).unwrap();
    symlink(f.0.join("metadata"), root.join(".git")).unwrap();
    rejected(&root, None);
}

#[test]
fn large_nested_worktrees_merge_changes_across_directories() {
    use git2::{IndexEntryExtendedFlag, IndexEntryFlag};

    let f = Fixture::new("wide");
    let root = f.root();
    let tracked = [
        "src/a/file",
        "src/b/deleted",
        "src/k/staged",
        "src/m/file",
        "src/z/file",
    ];
    for path in tracked {
        f.write(path, "original");
    }
    f.commit(&tracked);

    // Build a large, sparse index without writing thousands of test files.
    let repo = Repository::open(&root).unwrap();
    let mut index = repo.index().unwrap();
    let mut entry = index.get_path(Path::new("src/a/file"), 0).unwrap();
    entry.flags |= IndexEntryFlag::EXTENDED.bits();
    entry.flags_extended = IndexEntryExtendedFlag::SKIP_WORKTREE.bits();
    for dir in ["a", "m", "z"] {
        for i in 0..2500 {
            entry.path = format!("src/{dir}/sparse/file-{i:04}.txt").into_bytes();
            index.add(&entry).unwrap();
        }
    }
    let parent = repo.head().unwrap().peel_to_commit().unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    let author = Signature::now("Example", "test@example.invalid").unwrap();
    repo.commit(Some("HEAD"), &author, &author, "sparse", &tree, &[&parent])
        .unwrap();

    fs::remove_dir_all(root.join("src/b")).unwrap();
    fs::remove_dir_all(root.join("src/k")).unwrap();
    index.remove_path(Path::new("src/k/staged")).unwrap();
    f.write("src/t/index-only", "added");
    index.add_path(Path::new("src/t/index-only")).unwrap();
    fs::remove_dir_all(root.join("src/t")).unwrap();
    index.write().unwrap();
    let original = fs::read(root.join(".git/index")).unwrap();
    for dir in ["a", "m", "z"] {
        f.write(&format!("src/{dir}/file"), "updated");
        f.write(&format!("src/{dir}/new"), "new");
    }
    f.write("q/new", "new");
    f.write("src/m/node_modules/ignored", "ignored");
    let expected = b" M src/a/file\0 D src/b/deleted\0D  src/k/staged\0 M src/m/file\0AD src/t/index-only\0 M src/z/file\0?? q/new\0?? src/a/new\0?? src/m/new\0?? src/z/new\0";
    assert_eq!(success(&root, None), expected);
    rejected(&root, Some("src/a/sparse/file-0001.txt"));
    for i in 0..301 {
        f.write(&format!("src/m/page-{i:03}"), "page");
    }
    let page = success(&root, None);
    assert!(page.starts_with(&expected[..expected.len() - b"?? src/z/new\0".len()]));
    assert!(page.ends_with(b"?? src/m/page-290\0\0"));
    assert_eq!(fs::read(root.join(".git/index")).unwrap(), original);
}

#[test]
fn conflict_codes_follow_the_occupied_index_stages() {
    let f = Fixture::new("conflicts");
    f.write("base", "original");
    f.commit(&["base"]);
    let repo = Repository::open(f.root()).unwrap();
    let mut index = repo.index().unwrap();
    let mut entry = index.get_path(Path::new("base"), 0).unwrap();
    // Bits 12 and 13 encode the ancestor, ours and theirs stages.
    for (name, stages) in [
        ("one", &[1][..]),
        ("two", &[2]),
        ("three", &[3]),
        ("four", &[1, 2]),
        ("five", &[1, 3]),
        ("six", &[2, 3]),
        ("seven", &[1, 2, 3]),
    ] {
        entry.path = name.as_bytes().to_vec();
        for stage in stages {
            entry.flags = stage << 12;
            index.add(&entry).unwrap();
        }
        f.write(name, "conflict");
    }
    index.write().unwrap();
    assert_eq!(
        success(&f.root(), None),
        b"DU five\0UD four\0DD one\0UU seven\0AA six\0UA three\0AU two\0"
    );
}
