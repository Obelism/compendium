// A chosen file as the data URI that is saved
import { MAX_LOGO_BYTES } from '../../src/service/limits'

// Well above the size shown, for sharp screens
const WIDTH = 720
const HEIGHT = 168
const SVG = 'image/svg+xml'
const TYPES = ['image/png', 'image/jpeg', 'image/webp', SVG]

export const ACCEPT = TYPES.join(',')

const UNREADABLE = 'This image could not be read.'
const TOO_LARGE =
	'The image is larger than ' +
	MAX_LOGO_BYTES / 1024 +
	' KB. Use a smaller or simpler one.'

const dataUri = (blob: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => resolve(reader.result as string)
		reader.onerror = () => reject(new Error(UNREADABLE))
		reader.readAsDataURL(blob)
	})

async function readSvg(file: File) {
	if (file.size > MAX_LOGO_BYTES) throw new Error(TOO_LARGE)
	const uri = await dataUri(file)
	const image = new Image()
	image.src = uri
	await image.decode().catch(() => {
		throw new Error(UNREADABLE)
	})
	return uri
}

export async function readLogo(file: File): Promise<string> {
	if (!TYPES.includes(file.type)) {
		throw new Error('Choose a PNG, JPEG, WebP or SVG image.')
	}
	if (file.type === SVG) return readSvg(file)
	// Not a blob: URL, which the CSP blocks
	const bitmap = await createImageBitmap(file).catch(() => {
		throw new Error(UNREADABLE)
	})
	const scale = Math.min(1, WIDTH / bitmap.width, HEIGHT / bitmap.height)
	if (scale === 1 && file.size <= MAX_LOGO_BYTES) {
		bitmap.close()
		return dataUri(file)
	}
	const canvas = document.createElement('canvas')
	canvas.width = Math.max(1, Math.round(bitmap.width * scale))
	canvas.height = Math.max(1, Math.round(bitmap.height * scale))
	const context = canvas.getContext('2d')
	if (!context) throw new Error(UNREADABLE)
	context.imageSmoothingQuality = 'high'
	context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
	bitmap.close()
	// Not every browser writes WebP; a JPEG has no transparency to lose
	const types = ['image/png', 'image/webp']
	if (file.type === 'image/jpeg') types.push('image/jpeg')
	for (const type of types) {
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, type),
		)
		if (blob && blob.size <= MAX_LOGO_BYTES) return dataUri(blob)
	}
	throw new Error(TOO_LARGE)
}
