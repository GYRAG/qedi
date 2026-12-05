use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::DateTime;
use serde::{de::DeserializeOwned, Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::{self, Read},
};

const DOMAIN: &str = "qedi/receipt/v1";
const MAX_SAFE: u64 = (1 << 53) - 1;
type Hash = [u8; 32];
type Result<T> = std::result::Result<T, String>;

// Missing optional fields are omitted in Signed<Receipt>. Reject explicit null
// so that malformed inputs cannot alias the canonical form of a different object.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    id: String,
    seq: u64,
    payment_id: String,
    rule_hash: String,
    cart_hash: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    approval_id: Option<String>,
    amount_tetri: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    refunded_tetri: Option<u64>,
    state: State,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    tbc_pay_id: Option<String>,
    at: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum State {
    PendingApproval,
    Reserved,
    Submitting,
    Unknown,
    Held,
    Captured,
    Released,
    Refunded,
    Declined,
}

fn hash_from_hex(s: &str) -> Result<Hash> {
    let mut bytes = [0; 32];
    if s.bytes().any(|b| b.is_ascii_uppercase()) || hex::decode_to_slice(s, &mut bytes).is_err() {
        return Err("expected a lowercase SHA-256 digest".into());
    }
    Ok(bytes)
}

impl Receipt {
    fn validate(&self) -> Result<()> {
        if !(1..=MAX_SAFE).contains(&self.seq)
            || self.amount_tetri > MAX_SAFE
            || self.refunded_tetri.unwrap_or(0) > MAX_SAFE
        {
            return Err("invalid sequence or tetri amount".into());
        }
        if !valid_id(&self.id, "rcpt_")
            || !valid_id(&self.payment_id, "pay_")
            || self
                .approval_id
                .as_ref()
                .is_some_and(|s| !valid_id(s, "appr_"))
            || self
                .tbc_pay_id
                .as_ref()
                .is_some_and(|s| s.trim().is_empty())
        {
            return Err("invalid receipt identifier".into());
        }
        hash_from_hex(&self.rule_hash)?;
        hash_from_hex(&self.cart_hash)?;
        let time =
            DateTime::parse_from_rfc3339(&self.at).map_err(|_| "invalid receipt timestamp")?;
        if time.offset().local_minus_utc() != 0 {
            return Err("timestamp must be UTC".into());
        }
        Ok(())
    }
}

fn valid_id(s: &str, prefix: &str) -> bool {
    s.strip_prefix(prefix)
        .is_some_and(|tail| !tail.trim().is_empty())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Signed {
    domain: String,
    payload: Receipt,
    signer: String,
    sig: String,
}

impl Signed {
    fn validate(&self) -> Result<()> {
        if self.domain != DOMAIN || self.signer != "bank" {
            return Err("expected a bank receipt".into());
        }
        let sig = URL_SAFE_NO_PAD
            .decode(&self.sig)
            .map_err(|_| "invalid base64url signature")?;
        if sig.len() != 64 {
            return Err("invalid Ed25519 signature length".into());
        }
        self.payload.validate()
    }

    fn fingerprint(&self) -> Hash {
        Sha256::digest(canonical(self)).into()
    }
}

// All keys in this closed schema are ASCII. serde_json::Value uses sorted
// map keys by default. Strings remain UTF-8, and all numbers are JS-safe integers.
fn canonical(value: &impl Serialize) -> String {
    serde_json::to_value(value)
        .expect("serializable receipt")
        .to_string()
}

fn signing_text(receipt: &Receipt) -> String {
    canonical(&json!({"domain":DOMAIN, "payload":receipt}))
}

fn parent(left: &Hash, right: &Hash) -> Hash {
    let mut h = Sha256::new();
    h.update([1]);
    h.update(left);
    h.update(right);
    h.finalize().into()
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    Left,
    Right,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    side: Side,
    hash: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    receipts: Vec<Signed>,
    index: usize,
}

fn prove(batch: Batch) -> Result<Value> {
    if batch.index >= batch.receipts.len() {
        return Err("index outside receipt batch".into());
    }
    let mut seen = HashSet::new();
    let mut level = Vec::new();
    let mut prev = None;
    for signed in &batch.receipts {
        signed.validate()?;
        let r = &signed.payload;
        if prev.is_some_and(|seq| r.seq != seq + 1) || !seen.insert(&r.id) {
            return Err("batch needs consecutive sequences and distinct receipt ids".into());
        }
        level.push(signed.fingerprint());
        prev = Some(r.seq);
    }
    let mut index = batch.index;
    let mut steps = Vec::new();
    while level.len() > 1 {
        if let Some(sibling) = level.get(index ^ 1) {
            let side = if index.is_multiple_of(2) {
                Side::Right
            } else {
                Side::Left
            };
            steps.push(Step {
                side,
                hash: hex::encode(sibling),
            });
        }
        level = level
            .chunks(2)
            .map(|pair| match pair {
                [left, right] => parent(left, right),
                [single] => *single,
                _ => unreachable!(),
            })
            .collect();
        index /= 2;
    }
    Ok(json!({"root":hex::encode(level[0]), "steps":steps}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    receipt: Signed,
    steps: Vec<Step>,
    trusted_root: String,
}

fn parse<T: DeserializeOwned>(input: &[u8]) -> Result<T> {
    serde_json::from_slice(input).map_err(|e| e.to_string())
}

fn run(cmd: &str, input: &[u8]) -> Result<Value> {
    match cmd {
        "prepare" => {
            let r: Receipt = parse(input)?;
            r.validate()?;
            Ok(json!({"signing_text": signing_text(&r)}))
        }
        "inspect" => {
            let r: Signed = parse(input)?;
            r.validate()?;
            Ok(
                json!({"signing_text": signing_text(&r.payload), "fingerprint": hex::encode(r.fingerprint())}),
            )
        }
        "prove" => prove(parse(input)?),
        "check-proof" => {
            let check: Check = parse(input)?;
            check.receipt.validate()?;
            let expected = hash_from_hex(&check.trusted_root)?;
            let mut hash = check.receipt.fingerprint();
            for s in check.steps {
                let sibling = hash_from_hex(&s.hash)?;
                hash = match s.side {
                    Side::Left => parent(&sibling, &hash),
                    Side::Right => parent(&hash, &sibling),
                };
            }
            Ok(json!({"included": hash == expected}))
        }
        _ => Err("expected prepare, inspect, prove or check-proof".into()),
    }
}

fn main() {
    const LIMIT: usize = 8 * 1024 * 1024;
    let result = (|| {
        let mut input = Vec::new();
        io::stdin()
            .lock()
            .take((LIMIT + 1) as u64)
            .read_to_end(&mut input)
            .map_err(|e| e.to_string())?;
        if input.len() > LIMIT {
            return Err("input exceeds 8 MiB".into());
        }
        run(&std::env::args().nth(1).unwrap_or_default(), &input)
    })();
    match result {
        Ok(value) => println!("{value}"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
