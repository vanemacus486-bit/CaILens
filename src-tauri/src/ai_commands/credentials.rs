use std::ptr;

use windows::core::{HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::ERROR_NOT_FOUND;
use windows::Win32::Security::Credentials::{
    CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_MAX_CREDENTIAL_BLOB_SIZE,
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
};

use super::AiResult;

fn target(origin: &str) -> Vec<u16> {
    format!("com.cailens.app/ai/{origin}")
        .encode_utf16()
        .chain([0])
        .collect()
}

struct Credential(*mut CREDENTIALW);

impl Drop for Credential {
    fn drop(&mut self) {
        // CredReadW returns one OS allocation owning both the record and its blob.
        unsafe { CredFree(self.0.cast()) };
    }
}

pub(super) fn read(origin: &str) -> AiResult<Option<String>> {
    let target = target(origin);
    let mut credential = ptr::null_mut();
    // The UTF-16 target is NUL-terminated and the out pointer is writable.
    match unsafe {
        CredReadW(
            PCWSTR(target.as_ptr()),
            CRED_TYPE_GENERIC,
            None,
            &mut credential,
        )
    } {
        Ok(()) if !credential.is_null() => {}
        Err(error) if error.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0) => return Ok(None),
        _ => return Err("unavailable"),
    }
    let credential = Credential(credential);
    // The credential stays alive until the blob has been copied.
    let record = unsafe { &*credential.0 };
    if record.CredentialBlobSize == 0 {
        return Ok(None);
    }
    if record.CredentialBlob.is_null() || record.CredentialBlobSize > CRED_MAX_CREDENTIAL_BLOB_SIZE
    {
        return Err("unavailable");
    }
    let blob = unsafe {
        std::slice::from_raw_parts(record.CredentialBlob, record.CredentialBlobSize as usize)
    };
    String::from_utf8(blob.to_vec())
        .map(Some)
        .map_err(|_| "unavailable")
}

pub(super) fn write(origin: &str, key: String) -> AiResult<()> {
    let mut target = target(origin);
    let mut key = key.into_bytes();
    if key.is_empty() {
        // Deletion is idempotent. The target buffer stays alive through the call.
        return match unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) } {
            Ok(()) => Ok(()),
            Err(error) if error.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0) => Ok(()),
            Err(_) => Err("unavailable"),
        };
    }
    if key.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
        return Err("invalid_key");
    }
    let record = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(target.as_mut_ptr()),
        CredentialBlobSize: key.len() as u32,
        CredentialBlob: key.as_mut_ptr(),
        // Keep this credential across sign-ins for the current Windows user and machine.
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // Both backing buffers stay alive through the synchronous write.
    unsafe { CredWriteW(&record, 0) }.map_err(|_| "unavailable")
}
