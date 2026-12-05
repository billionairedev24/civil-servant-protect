import { Alert } from 'react-native'
import { launchCamera, launchImageLibrary, type Asset } from 'react-native-image-picker'
import type { UploadFile } from '../../src/api/client'
import type { Strings } from '../../src/i18n'

/** The server's cap, checked here so a bad photograph fails before the upload. */
const MAX_BYTES = 10 * 1024 * 1024

/**
 * One paper, photographed.
 *
 * Camera first, because that is what a family has: a certificate on a table and
 * a phone. The gallery is the second option rather than the first — somebody
 * who already photographed it, or was sent it on WhatsApp.
 *
 * Quality is capped rather than maximised. A 12-megapixel photograph of an A4
 * sheet is four megabytes of paper texture; a benefit officer needs to read the
 * writing, and the member is paying for every byte of it.
 */
/*
 * The strings come in as a parameter: this is a module function, not a
 * component, so there is no useT() to call here. The caller passes its own.
 */
export async function pickDocument(t: Strings): Promise<UploadFile | null> {
  const asset = await choose(t)
  if (!asset?.uri) return null

  if ((asset.fileSize ?? 0) > MAX_BYTES) {
    Alert.alert(t.ph_doc_too_large_title, t.ph_doc_too_large_body)
    return null
  }

  /*
   * Read into a blob, because the body is PUT raw.
   *
   * React Native's fetch takes a `file://` URI for multipart form data, but
   * this is a presigned PUT of the bytes themselves — the storage service is
   * not parsing a form. `fetch(uri).blob()` is how those bytes are got at.
   */
  const response = await fetch(asset.uri)
  const body = await response.blob()

  return {
    name: asset.fileName ?? 'document.jpg',
    // The server accepts PDF, JPEG and PNG and enforces it; the camera gives
    // JPEG, and a missing type here would be sent as an empty string and
    // refused with a message about the file rather than about the phone.
    type: asset.type ?? 'image/jpeg',
    size: asset.fileSize ?? body.size,
    body,
  }
}

async function choose(t: Strings): Promise<Asset | null> {
  const fromCamera = await new Promise<boolean>((resolve) => {
    Alert.alert(
      t.ph_doc_send_title,
      t.ph_doc_send_body,
      [
        { text: t.ph_doc_camera, onPress: () => resolve(true) },
        { text: t.ph_doc_library, onPress: () => resolve(false) },
        { text: t.ph_cancel, style: 'cancel', onPress: () => resolve(false) },
      ],
      { cancelable: true },
    )
  })

  const options = {
    mediaType: 'photo' as const,
    // Enough to read a certificate, small enough to send on a bad connection.
    maxWidth: 2000,
    maxHeight: 2000,
    quality: 0.8 as const,
    includeBase64: false,
  }

  const result = fromCamera
    ? await launchCamera({ ...options, saveToPhotos: false })
    : await launchImageLibrary(options)

  if (result.didCancel || result.errorCode) return null
  return result.assets?.[0] ?? null
}
