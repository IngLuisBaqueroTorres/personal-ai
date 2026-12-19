
#[cfg(target_os = "windows")]
mod platform {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null_mut, null};

    use windows_sys::Win32::Foundation::{
        GetLastError,
        ERROR_NOT_FOUND,
    };

    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW,
        CredFree,
        CredReadW,
        CredWriteW,
        CREDENTIALW,
        CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
        CRED_MAX_CREDENTIAL_BLOB_SIZE,
    };

    use windows_sys::core::PCWSTR;

    const TARGET_PREFIX: &str = "PersonalAI:provider:";

    fn target_name(provider: &str) -> Result<Vec<u16>, String> {
        if provider.is_empty()
            || !provider.chars().all(|c| {
                c.is_ascii_alphanumeric() || c == '-' || c == '_'
            })
        {
            return Err("Identificador de proveedor inválido".to_string());
        }

        let name = format!("{TARGET_PREFIX}{provider}");

        let mut wide: Vec<u16> = OsStr::new(&name)
            .encode_wide()
            .collect();

        wide.push(0);

        Ok(wide)
    }

    pub fn save(provider: &str, secret: &str) -> Result<(), String> {
        if secret.is_empty() {
            return Err("La credencial no puede estar vacía".to_string());
        }

        let mut target = target_name(provider)?;
        let mut blob = secret.as_bytes().to_vec();

        if blob.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
            return Err("La credencial supera el tamaño permitido".to_string());
        }

        let mut credential: CREDENTIALW = unsafe {
            std::mem::zeroed()
        };

        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = target.as_mut_ptr();
        credential.CredentialBlobSize = blob.len() as u32;
        credential.CredentialBlob = blob.as_mut_ptr();
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;

        let result = unsafe {
            CredWriteW(&credential, 0)
        };

        blob.fill(0);

        if result == 0 {
            return Err(format!(
                "No se pudo guardar la credencial: {}",
                std::io::Error::last_os_error()
            ));
        }

        Ok(())
    }

    pub fn get(provider: &str) -> Result<Option<String>, String> {
        let target = target_name(provider)?;
        let mut credential: *mut CREDENTIALW = null_mut();

        let result = unsafe {
            CredReadW(
                target.as_ptr() as PCWSTR,
                CRED_TYPE_GENERIC,
                0,
                &mut credential,
            )
        };

        if result == 0 {
            let error = unsafe { GetLastError() };

            if error == ERROR_NOT_FOUND {
                return Ok(None);
            }

            return Err(format!(
                "No se pudo leer la credencial: {}",
                std::io::Error::last_os_error()
            ));
        }

        if credential.is_null() {
            return Err("Windows devolvió una credencial inválida".to_string());
        }

        let result = unsafe {
            let item = &*credential;

            if item.CredentialBlob.is_null() {
                Err("La credencial no contiene datos".to_string())
            } else {
                let bytes = std::slice::from_raw_parts(
                    item.CredentialBlob,
                    item.CredentialBlobSize as usize,
                );

                String::from_utf8(bytes.to_vec())
                    .map(Some)
                    .map_err(|_| "La credencial no tiene un formato válido".to_string())
            }
        };

        unsafe {
            CredFree(credential as *const _);
        }

        result
    }
    pub fn contains(provider: &str) -> Result<bool, String> {
        let target = target_name(provider)?;
        let mut credential: *mut CREDENTIALW = null_mut();

        let result = unsafe {
            CredReadW(
                target.as_ptr() as PCWSTR,
                CRED_TYPE_GENERIC,
                0,
                &mut credential,
            )
        };

        if result == 0 {
            let error = unsafe { GetLastError() };

            if error == ERROR_NOT_FOUND {
                return Ok(false);
            }

            return Err(format!(
                "No se pudo comprobar la credencial: {}",
                std::io::Error::last_os_error()
            ));
        }

        if credential.is_null() {
            return Ok(false);
        }

        unsafe {
            CredFree(credential as *const _);
        }

        Ok(true)
    }

    pub fn delete(provider: &str) -> Result<(), String> {
        let target = target_name(provider)?;

        let result = unsafe {
            CredDeleteW(
                target.as_ptr(),
                CRED_TYPE_GENERIC,
                0,
            )
        };

        if result == 0 {
            let error = unsafe { GetLastError() };

            if error == ERROR_NOT_FOUND {
                return Ok(());
            }

            return Err(format!(
                "No se pudo eliminar la credencial: {}",
                std::io::Error::last_os_error()
            ));
        }

        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    pub fn save(_: &str, _: &str) -> Result<(), String> {
        Err("El almacenamiento seguro aún no está disponible en esta plataforma".to_string())
    }

    pub fn get(_: &str) -> Result<Option<String>, String> {
        Err("El almacenamiento seguro aún no está disponible en esta plataforma".to_string())
    }

    pub fn delete(_: &str) -> Result<(), String> {
        Err("El almacenamiento seguro aún no está disponible en esta plataforma".to_string())
    }

    pub fn contains(_: &str) -> Result<bool, String> {
        Err("El almacenamiento seguro aún no está disponible en esta plataforma".to_string())
    }
}
pub fn has_credential(provider: &str) -> Result<bool, String> {
    platform::contains(provider)
}

pub fn save_credential(provider: &str, secret: &str) -> Result<(), String> {
    platform::save(provider, secret)
}

pub fn get_credential(provider: &str) -> Result<Option<String>, String> {
    platform::get(provider)
}

pub fn delete_credential(provider: &str) -> Result<(), String> {
    platform::delete(provider)
}
