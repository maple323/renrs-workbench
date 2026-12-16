use aes::Aes256;
use aes::cipher::{BlockCipherDecrypt, KeyInit};
use std::collections::HashMap;

fn decrypt_in_place<'a>(
    data: &'a mut [u8],
    key: &Aes256,
    iv: &[u8; 16],
) -> Result<&'a [u8], Box<dyn std::error::Error>> {
    if data.is_empty() {
        return Err("decrypt_in_place: empty block.".into());
    }
    if data.len() % 16 != 0 {
        return Err(format!(
            "decrypt_in_place: length {} is not a multiple of 16.",
            data.len()
        )
        .into());
    }
    let mut prev_iv = *iv;
    // 标准 CBC 解密：AES 解密当前块 → XOR 前一密文块（首块用 IV）
    for chunk in data.chunks_exact_mut(16) {
        let current_cipher: [u8; 16] = chunk.try_into().unwrap();
        key.decrypt_block(chunk.try_into().unwrap());
        for i in 0..16 {
            chunk[i] ^= prev_iv[i];
        }
        prev_iv = current_cipher;
    }
    // PKCS7 校验
    let pad_len = *data.last().unwrap() as usize;
    if pad_len == 0 || pad_len > 16 {
        return Err("Invalid Key! PKCS7 validation failed.".into());
    }
    for &b in &data[data.len() - pad_len..] {
        if b != pad_len as u8 {
            return Err("Invalid Key! PKCS7 padding mismatch!".into());
        }
    }
    Ok(&data[..data.len() - pad_len])
}

#[allow(unused)]
pub fn decrypt_to_memory(
    key: &[u8; 32],
    enc_file: Vec<u8>,
) -> Result<HashMap<String, Vec<u8>>, Box<dyn std::error::Error>> {
    let mut data = enc_file;
    let mut pos: usize = 0;
    let file_total = data.len();

    // 头部：[IV1(16)][len(4)]
    if data.len() < 20 {
        return Err("Invalid enc file: too short.".into());
    }
    let iv1 = data[0..16].try_into()?;
    let cipher_len1 = u32::from_le_bytes(data[16..20].try_into()?) as usize;
    pos = 20;
    let Some(block1_end) = pos.checked_add(cipher_len1) else {
        return Err(format!("Block 1 cipher len {} overflow at offset {}.", cipher_len1, pos).into());
    };
    if block1_end > file_total {
        return Err(format!(
            "Block 1 cipher len {} > remaining {} bytes at offset {}.",
            cipher_len1,
            file_total - pos,
            pos
        )
        .into());
    }
    // Block 1：(name_len(1)+data_len(4)) × N ++ IV2(16) ++ PKCS7
    let cipher = Aes256::new(key.into());
    let block1_plain = decrypt_in_place(&mut data[pos..block1_end], &cipher, &iv1)?;

    let mut b1_pos = 0;
    let mut headers: Vec<(u8, u32)> = Vec::new();
    while b1_pos + 21 <= block1_plain.len() {
        let name_len = block1_plain[b1_pos];
        b1_pos += 1;
        let data_len = u32::from_le_bytes(block1_plain[b1_pos..b1_pos + 4].try_into()?);
        b1_pos += 4;
        if data_len as usize > file_total {
            return Err(format!(
                "Block 1 header #{} invalid: data_len = {} > file total {}.",
                headers.len() + 1,
                data_len,
                file_total
            )
            .into());
        }
        headers.push((name_len, data_len));
    }
    if b1_pos + 16 != block1_plain.len() {
        return Err("Block 1 format mismatch.".into());
    }
    let iv2: [u8; 16] = block1_plain[b1_pos..b1_pos + 16].try_into()?;
    pos += cipher_len1;

    // Block 2 长度：Σ(name_len+data_len) + IV3(16) + text_plain_len(4)
    let mut plain_len_2: usize = 16 + 4;
    for &(name_len, data_len) in &headers {
        plain_len_2 += name_len as usize + data_len as usize;
    }
    let cipher_len_2 = plain_len_2 + (16 - plain_len_2 % 16);
    if pos + cipher_len_2 > file_total {
        return Err(format!(
            "Block 2 cipher len {} (plain {} + pad) > remaining {} bytes at offset {}.",
            cipher_len_2,
            plain_len_2,
            file_total - pos,
            pos
        )
        .into());
    }
    // Block 2：[name][data] × N ++ IV3(16) ++ text_plain_len(4) ++ PKCS7
    let block2_plain = decrypt_in_place(&mut data[pos..pos + cipher_len_2], &cipher, &iv2)?;

    let mut b2_pos = 0;
    let mut map: HashMap<String, Vec<u8>> = HashMap::new();
    for &(name_len, data_len) in &headers {
        if b2_pos + name_len as usize + data_len as usize > block2_plain.len() {
            return Err(format!(
                "Block 2 entry out of range: need {} bytes at offset {}, plain len {}.",
                name_len as usize + data_len as usize,
                b2_pos,
                block2_plain.len()
            )
            .into());
        }
        let name = String::from_utf8(block2_plain[b2_pos..b2_pos + name_len as usize].to_vec())?;
        b2_pos += name_len as usize;
        let file_data = block2_plain[b2_pos..b2_pos + data_len as usize].to_vec();
        b2_pos += data_len as usize;
        map.insert(name, file_data);
    }
    if b2_pos + 20 > block2_plain.len() {
        return Err("Block 2 tail (IV3 + TextPlainLen) out of range.".into());
    }
    let iv3: [u8; 16] = block2_plain[b2_pos..b2_pos + 16].try_into()?;
    b2_pos += 16;
    let text_plain_len = u32::from_le_bytes(block2_plain[b2_pos..b2_pos + 4].try_into()?) as usize;
    pos += cipher_len_2;

    // Block 3：JSON 文本 ++ PKCS7
    let cipher_len_3 = text_plain_len + (16 - text_plain_len % 16);
    if pos + cipher_len_3 > file_total {
        return Err(format!(
            "Block 3 cipher len {} > remaining {} bytes at offset {} (text_plain_len = {}).",
            cipher_len_3,
            file_total - pos,
            pos,
            text_plain_len
        )
        .into());
    }

    let block3_plain = decrypt_in_place(&mut data[pos..pos + cipher_len_3], &cipher, &iv3)?;
    if text_plain_len > block3_plain.len() {
        return Err(format!(
            "text_plain_len {} > block3 plain len {}.",
            text_plain_len,
            block3_plain.len()
        )
        .into());
    }
    map.insert("main".to_string(), block3_plain[..text_plain_len].to_vec());
    Ok(map)
}

use base64::{Engine as _, engine::general_purpose::STANDARD};
pub fn decrypt_aes_key(base64_key: &str) -> Result<[u8; 32], Box<dyn std::error::Error>> {
    STANDARD
        .decode(base64_key)?
        .try_into()
        .map_err(|v: Vec<u8>| {
            format!("AES key length is not 32 bytes，actually: {}", v.len()).into()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes::cipher::BlockCipherEncrypt;

    fn encrypt_cbc_pkcs7(plain: &[u8], key: &[u8; 32], iv: &[u8; 16]) -> Vec<u8> {
        let cipher = Aes256::new(key.into());
        let pad_len = 16 - (plain.len() % 16);
        let mut buf = plain.to_vec();
        buf.resize(plain.len() + pad_len, pad_len as u8);

        let mut prev = *iv;
        for chunk in buf.chunks_exact_mut(16) {
            for i in 0..16 {
                chunk[i] ^= prev[i];
            }
            cipher.encrypt_block(chunk.try_into().unwrap());
            prev.copy_from_slice(chunk);
        }
        buf
    }

    #[test]
    fn block1_cipher_len_out_of_bounds_returns_err() {
        let key = [0x11u8; 32];
        let mut enc = vec![0u8; 20];
        // cipher_len1 = 64, but remaining bytes = 0
        enc[16..20].copy_from_slice(&64u32.to_le_bytes());

        let err = decrypt_to_memory(&key, enc).unwrap_err();
        assert!(err.to_string().contains("Block 1 cipher len"));
    }

    #[test]
    fn block1_misaligned_header_returns_err_instead_of_panic() {
        let key = [0x22u8; 32];
        let iv1 = [0x33u8; 16];
        // 18 bytes plain: 16 (IV2) + 2 leftover bytes (< 5-byte header entry)
        let block1_cipher = encrypt_cbc_pkcs7(&[0u8; 18], &key, &iv1);

        let mut enc = Vec::with_capacity(20 + block1_cipher.len());
        enc.extend_from_slice(&iv1);
        enc.extend_from_slice(&(block1_cipher.len() as u32).to_le_bytes());
        enc.extend_from_slice(&block1_cipher);

        let err = decrypt_to_memory(&key, enc).unwrap_err();
        assert!(err.to_string().contains("Block 1 format mismatch"));
    }
}
