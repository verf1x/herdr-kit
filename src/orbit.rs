//! Map catalogue IDs to carousel slots without changing the saved selection.
use regex::Regex;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::LazyLock};

fn family(model: &Value) -> Option<(String, Vec<u64>)> {
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)gpt[-_ ]*(\d+(?:\.\d+)*)[-_ ]+(astra|sol|terra|luna)\b").unwrap()
    });
    let text = format!(
        "{} {}",
        model["id"].as_str()?,
        model["name"].as_str().unwrap_or_default()
    );
    let m = RE.captures(&text)?;
    Some((
        m[2].to_lowercase(),
        m[1].split('.')
            .map(str::parse)
            .collect::<Result<_, _>>()
            .ok()?,
    ))
}

pub fn slots(models: &[Value]) -> Value {
    let entries: Vec<_> = models
        .iter()
        .filter_map(|m| {
            let id = m["id"].as_str()?;
            (!id.is_empty() && id != "default").then(|| (id, family(m)))
        })
        .collect();
    let mut best = HashMap::new();
    for (id, info) in &entries {
        if let Some((name, version)) = info {
            let slot = best.entry(name).or_insert((version, id));
            if version > slot.0 {
                *slot = (version, id);
            }
        }
    }
    let mut order = vec![];
    let mut anchors = json!({});
    let mut planets = json!({});
    for (id, info) in &entries {
        let target = info.as_ref().map_or(id, |(name, _)| best[name].1);
        anchors[*id] = json!(target);
        if id == target {
            let planet = match info.as_ref().map(|(name, _)| name.as_str()) {
                Some("luna") => 0,
                Some("terra") => 1,
                Some("sol") => 2,
                Some("astra") => 3,
                _ => order.len() % 4,
            };
            planets[*id] = json!(planet);
            order.push(id);
        }
    }
    json!({"order": order, "anchors": anchors, "planets": planets})
}

#[test]
fn old_versions_keep_their_slot_without_hiding_other_models() {
    let models = json!([{"id":"default"}, {"id":"gpt-6.9-sol"}, {"id":"custom"},
        {"id":"new","name":"GPT 6.10 Sol"}, {"id":"gpt-6-luna"}]);
    let orbit = slots(models.as_array().unwrap());
    assert_eq!(orbit["order"], json!(["custom", "new", "gpt-6-luna"]));
    assert_eq!(orbit["planets"]["new"], 2);
    assert_eq!(orbit["anchors"]["gpt-6.9-sol"], "new");
}
