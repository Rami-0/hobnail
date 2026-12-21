//! Hardware names from the same read-only mounts as the live metrics.
//! Only model information is collected. Serial numbers and UUIDs are omitted.
use std::collections::HashSet;
use std::path::Path;

#[derive(Clone, Debug, Default)]
pub struct Machine {
    pub model: Option<String>,
    pub cpu: Option<String>,
    pub physical_cores: Option<usize>,
}

fn text(s: &str) -> Option<String> {
    let s = s.trim_matches(['\0', '\n', ' ', '\t', '\r']);
    if s.is_empty()
        || matches!(
            s.to_ascii_lowercase().as_str(),
            "none"
                | "unknown"
                | "not specified"
                | "default string"
                | "system product name"
                | "system manufacturer"
                | "system version"
                | "to be filled by o.e.m."
                | "n/a"
        )
    {
        return None;
    }
    Some(s.chars().filter(|c| !c.is_control()).take(128).collect())
}

fn model(path: &Path) -> Option<String> {
    text(&std::fs::read_to_string(path).ok()?)
}

fn system_name(sys: &Path) -> Option<String> {
    let dmi = sys.join("class/dmi/id");
    let vendor = model(&dmi.join("sys_vendor"));
    let name = model(&dmi.join("product_name"));
    // Some laptops put a short type code in product_name and the full
    // marketing name, including the manufacturer, in product_version.
    let branded = |s: &str| {
        vendor
            .as_ref()
            .is_some_and(|v| s.to_lowercase().starts_with(&v.to_lowercase()))
    };
    if let Some(version) = model(&dmi.join("product_version")).filter(|v| branded(v)) {
        return Some(version);
    }
    if let Some(name) = name {
        if !branded(&name) {
            if let Some(v) = vendor {
                return Some(format!("{v} {name}"));
            }
        }
        return Some(name);
    }
    model(&sys.join("firmware/devicetree/base/model")).or_else(|| model(&dmi.join("board_name")))
}

pub fn machine(proc: &Path, sys: &Path) -> Machine {
    let info = std::fs::read_to_string(proc.join("cpuinfo")).unwrap_or_default();
    let mut cpu = None;
    let mut cores = HashSet::new();
    let mut complete = true;
    for block in info.split("\n\n") {
        let mut package = None;
        let mut core = None;
        let mut processor = false;
        for (key, value) in block.lines().filter_map(|line| line.split_once(':')) {
            match key.trim() {
                "model name" | "Processor" if cpu.is_none() => cpu = text(value),
                "processor" => processor = true,
                "physical id" => package = value.trim().parse::<u32>().ok(),
                "core id" => core = value.trim().parse::<u32>().ok(),
                _ => {}
            }
        }
        if processor {
            if let Some(pair) = package.zip(core) {
                cores.insert(pair);
            } else {
                complete = false;
            }
        }
    }
    Machine {
        model: system_name(sys),
        cpu: cpu.map(|s| {
            s.replace("(R)", "")
                .replace("(TM)", "")
                .replace(" CPU @ ", " @ ")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        }),
        physical_cores: (complete && !cores.is_empty()).then_some(cores.len()),
    }
}

/// An exact PCI match works offline, including in the scratch image where
/// there is no lspci. A vendor and ID are still useful on an unknown card.
pub fn graphics(dev: &Path) -> (Option<String>, Option<String>) {
    let id = |field: &str| {
        let s = std::fs::read_to_string(dev.join(field)).ok()?;
        u16::from_str_radix(s.trim().trim_start_matches("0x"), 16).ok()
    };
    let pci = id("vendor")
        .zip(id("device"))
        .map(|(v, d)| format!("{v:04x}:{d:04x}"));
    let name = model(&dev.join("product_name")).or_else(|| {
        let key = pci.as_ref()?;
        let models = include_str!("gpu-models.txt");
        models
            .lines()
            .find_map(|line| line.strip_prefix(key)?.strip_prefix(' '))
            .map(str::to_owned)
    });
    (name, pci)
}
