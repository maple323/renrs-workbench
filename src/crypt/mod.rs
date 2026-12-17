use aes::Aes256;
use aes::cipher::{BlockCipherDecrypt, KeyInit};
#[cfg(test)]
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

type PackageResult<T> = Result<T, Box<dyn std::error::Error>>;

fn padded_len(len: usize) -> PackageResult<usize> {
    len.checked_add(16 - len % 16)
        .ok_or_else(|| "Cipher length overflow.".into())
}

/// Visit entries in-place. The workbench only counts assets, so neither
/// decrypted media nor the legacy main script is copied into a second cache.
fn visit_entries(
    key: &[u8; 32],
    mut data: Vec<u8>,
    mut visit: impl FnMut(&str, &[u8]),
) -> PackageResult<usize> {
    // [IV1:16][first cipher length:4][three CBC/PKCS7 blocks]
    let (header, rest) = data
        .split_at_mut_checked(20)
        .ok_or("Invalid enc file: too short.")?;
    let iv1 = header[..16].try_into()?;
    let first_len = u32::from_le_bytes(header[16..].try_into()?) as usize;
    let (first, rest) = rest
        .split_at_mut_checked(first_len)
        .ok_or("Block 1 cipher len out of range.")?;
    let cipher = Aes256::new(key.into());
    let first = decrypt_in_place(first, &cipher, &iv1)?;
    let records_len = first.len().checked_sub(16).ok_or("Block 1 missing IV.")?;
    let (records, iv2) = first.split_at(records_len);
    if records.len() % 5 != 0 {
        return Err("Block 1 format mismatch.".into());
    }

    // [name length:1][data length:4] entries followed by IV2 in the first block.
    // Revisit the header records directly, avoiding a second header allocation.
    let fields = records.chunks_exact(5).map(|record| {
        (
            record[0] as usize,
            u32::from_le_bytes([record[1], record[2], record[3], record[4]]) as usize,
        )
    });
    let mut second_len = 20usize; // IV3 + main script length
    for (name_len, data_len) in fields.clone() {
        second_len = second_len
            .checked_add(name_len)
            .and_then(|n| n.checked_add(data_len))
            .ok_or("Block 2 length overflow.")?;
    }
    let (second, third) = rest
        .split_at_mut_checked(padded_len(second_len)?)
        .ok_or("Block 2 cipher len out of range.")?;
    let second = decrypt_in_place(second, &cipher, &iv2.try_into()?)?;
    if second.len() != second_len {
        return Err("Block 2 format mismatch.".into());
    }
    let entry_count = fields.len();
    let mut cursor = second;
    for (name_len, data_len) in fields {
        let (name, remainder) = cursor
            .split_at_checked(name_len)
            .ok_or("Missing entry name.")?;
        let (bytes, remainder) = remainder
            .split_at_checked(data_len)
            .ok_or("Missing entry data.")?;
        visit(std::str::from_utf8(name)?, bytes);
        cursor = remainder;
    }
    let (iv3, length) = cursor.split_at_checked(16).ok_or("Missing IV3.")?;
    let text_len = u32::from_le_bytes(length.try_into()?) as usize;
    let third = third
        .get_mut(..padded_len(text_len)?)
        .ok_or("Block 3 cipher len out of range.")?;
    let main = decrypt_in_place(third, &cipher, &iv3.try_into()?)?;
    if main.len() != text_len {
        return Err("Block 3 format mismatch.".into());
    }
    visit("main", main);
    Ok(entry_count)
}

pub fn inspect_entries(key: &[u8; 32], data: Vec<u8>) -> PackageResult<usize> {
    visit_entries(key, data, |_, _| {})
}

#[cfg(test)]
fn decrypt_to_memory(key: &[u8; 32], data: Vec<u8>) -> PackageResult<HashMap<String, Vec<u8>>> {
    let mut map = HashMap::new();
    visit_entries(key, data, |name, bytes| {
        map.insert(name.to_owned(), bytes.to_vec());
    })?;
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
pub(crate) mod tests {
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

    pub(crate) fn example(key: &[u8; 32], entries: &[(&str, &[u8])]) -> Vec<u8> {
        let (iv1, iv2, iv3) = ([1; 16], [2; 16], [3; 16]);
        let mut headers = Vec::new();
        let mut files = Vec::new();
        for (name, bytes) in entries {
            headers.push(u8::try_from(name.len()).unwrap());
            headers.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            files.extend_from_slice(name.as_bytes());
            files.extend_from_slice(bytes);
        }
        let main = b"{}";
        headers.extend_from_slice(&iv2);
        files.extend_from_slice(&iv3);
        files.extend_from_slice(&(main.len() as u32).to_le_bytes());
        let first = encrypt_cbc_pkcs7(&headers, key, &iv1);
        let mut out = iv1.to_vec();
        out.extend_from_slice(&(first.len() as u32).to_le_bytes());
        out.extend(first);
        out.extend(encrypt_cbc_pkcs7(&files, key, &iv2));
        out.extend(encrypt_cbc_pkcs7(main, key, &iv3));
        out
    }

    #[test]
    fn inspection_matches_legacy_entry_data() {
        let key = [11; 32];
        let file = example(&key, &[("图", b"cover"), ("music", b"")]);
        assert_eq!(inspect_entries(&key, file.clone()).unwrap(), 2);
        let map = decrypt_to_memory(&key, file).unwrap();
        assert_eq!(map["图"], b"cover");
        assert_eq!(map["music"], b"");
        assert_eq!(map["main"], b"{}");
    }

    #[test]
    fn no_partial_package_counts_as_a_complete_inspection() {
        let key = [16; 32];
        for length in [0, 15, 16, 17, 31, 32] {
            let file = example(&key, &[("cover", &vec![42; length])]);
            assert_eq!(inspect_entries(&key, file.clone()).unwrap(), 1);
            for end in 0..file.len() {
                assert!(inspect_entries(&key, file[..end].to_vec()).is_err());
            }
        }
    }

    #[test]
    fn padded_length_accounts_for_full_blocks_and_overflow() {
        assert_eq!(padded_len(0).unwrap(), 16);
        assert_eq!(padded_len(16).unwrap(), 32);
        assert!(padded_len(usize::MAX).is_err());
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
