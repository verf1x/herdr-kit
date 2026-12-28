//! Web Crypto protocol v2. Keep the transcript byte-for-byte compatible with secure.js.
use super::*;
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, OsRng, rand_core::RngCore},
};
use data_encoding::{BASE64, HEXLOWER};
use hkdf::Hkdf;
use p256::{
    PublicKey, SecretKey,
    ecdh::diffie_hellman,
    pkcs8::{DecodePrivateKey, EncodePrivateKey, LineEnding},
};
use sha2::{Digest, Sha256};

pub(super) fn route(kind: &str, text: &str) -> String {
    HEXLOWER.encode(&Sha256::digest(format!("herdr-kit/{kind}/{text}")))
}

pub(super) struct Identity {
    secret: SecretKey,
    pub key: String,
}

impl Identity {
    pub fn load() -> Result<Self> {
        let path = state_dir().join("mobile-key.pem");
        let secret = match fs::read_to_string(&path) {
            Ok(pem) => SecretKey::from_pkcs8_pem(&pem)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let secret = SecretKey::random(&mut OsRng);
                cache::write_down(&path, secret.to_pkcs8_pem(LineEnding::LF)?.as_bytes())?;
                secret
            }
            Err(e) => return Err(e.into()),
        };
        let key = BASE64.encode(&secret.public_key().to_sec1_bytes());
        Ok(Self { secret, key })
    }
    pub fn hello(&self) -> Value {
        let mut bytes = [0; 32];
        OsRng.fill_bytes(&mut bytes);
        json!({"key":self.key,"nonce":BASE64.encode(&bytes)})
    }
    pub fn accept(
        &self,
        computer: &Value,
        phone: &Value,
        origin: &str,
        code: &str,
    ) -> Result<(Keys, String, Value)> {
        let peer = phone["key"].as_str().context("key")?;
        let nonce = phone["nonce"].as_str().context("nonce")?;
        ensure!(peer.len() == 88 && BASE64.decode(nonce.as_bytes())?.len() == 32);
        let point = PublicKey::from_sec1_bytes(&BASE64.decode(peer.as_bytes())?)?;
        ensure!(BASE64.encode(&point.to_sec1_bytes()) == peer);
        let shared = diffie_hellman(self.secret.to_nonzero_scalar(), point.as_affine());
        let salt = Sha256::new()
            .chain_update(computer["nonce"].as_str().context("nonce")?)
            .chain_update(nonce)
            .finalize();
        let kdf = Hkdf::<Sha256>::new(Some(&salt), shared.raw_secret_bytes());
        let expand = |purpose: &str, bytes: &mut [u8]| -> Result<()> {
            let info = serde_json::to_vec(&[
                "herdr-kit/mobile/2",
                origin,
                &self.key,
                peer,
                code,
                purpose,
            ])?;
            kdf.expand(&info, bytes)
                .map_err(|_| anyhow::anyhow!("hkdf"))
        };
        let direction = |purpose| -> Result<Direction> {
            let mut key = [0; 32];
            expand(purpose, &mut key)?;
            Ok(Direction(Aes256Gcm::new((&key).into()), 0))
        };
        let mut check = [0; 4];
        expand("compare", &mut check)?;
        let pin = format!("{:06}", u32::from_be_bytes(check) % 1_000_000);
        let mut keys = Keys {
            send: direction("to phone")?,
            receive: direction("to computer")?,
        };
        let proof = serde_json::from_str(&keys.open(phone["proof"].as_str().context("proof")?)?)?;
        Ok((keys, pin, proof))
    }
}
struct Direction(Aes256Gcm, u64);
impl Direction {
    fn next(&mut self) -> Result<[u8; 12]> {
        let mut iv = [0; 12];
        iv[4..].copy_from_slice(&self.1.to_be_bytes());
        self.1 = self.1.checked_add(1).context("counter")?;
        Ok(iv)
    }
}
pub(super) struct Keys {
    send: Direction,
    receive: Direction,
}
impl Keys {
    pub fn seal(&mut self, text: &str) -> Result<String> {
        let nonce = Nonce::from(self.send.next()?);
        Ok(BASE64.encode(
            &self
                .send
                .0
                .encrypt(&nonce, text.as_bytes())
                .map_err(|_| anyhow::anyhow!("seal"))?,
        ))
    }
    pub fn open(&mut self, text: &str) -> Result<String> {
        let nonce = Nonce::from(self.receive.next()?);
        let bytes = BASE64.decode(text.as_bytes())?;
        Ok(String::from_utf8(
            self.receive
                .0
                .decrypt(&nonce, bytes.as_ref())
                .map_err(|_| anyhow::anyhow!("open"))?,
        )?)
    }
}
