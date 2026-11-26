package media

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png"
	"math"
	"strings"
	"time"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	MaxUploadBytes   = 12 * 1024 * 1024 // 12 MB raw upload cap
	MaxFullDimension = 1920
	ThumbMaxWidth    = 480
)

// EXIFMetadata holds fields extracted from the uploaded image BEFORE privacy-stripping re-encode.
type EXIFMetadata struct {
	Orientation int
	CapturedAt  *time.Time
	GPSLat      *float64
	GPSLng      *float64
}

// ProcessedImage is the privacy-stripped, resized, tamper-hashed output ready for ObjectStore.
type ProcessedImage struct {
	FullBytes  []byte
	ThumbBytes []byte
	MimeType   string
	SHA256Hex  string
	SizeBytes  int64
	Width      int
	Height     int
	EXIF       EXIFMetadata
}

// ProcessImage validates raw JPEG/PNG/WebP bytes, extracts EXIF capture time/GPS/orientation,
// normalizes orientation, strips all EXIF/XMP metadata by re-encoding to clean JPEG, generates a
// 480px thumbnail, and computes the SHA-256 tamper-evidence digest.
func ProcessImage(raw []byte) (*ProcessedImage, error) {
	if len(raw) == 0 {
		return nil, errors.New("empty image file")
	}
	if len(raw) > MaxUploadBytes {
		return nil, fmt.Errorf("image exceeds maximum size of %d MB", MaxUploadBytes/(1024*1024))
	}

	exifMeta := extractJPEGEXIF(raw)

	srcImg, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("unsupported or corrupted image (use JPEG, PNG, or WebP): %w", err)
	}

	if exifMeta.Orientation >= 2 && exifMeta.Orientation <= 8 {
		srcImg = applyOrientation(srcImg, exifMeta.Orientation)
	}

	fullImg := resizeToFit(srcImg, MaxFullDimension, MaxFullDimension)
	var fullBuf bytes.Buffer
	if err := jpeg.Encode(&fullBuf, fullImg, &jpeg.Options{Quality: 82}); err != nil {
		return nil, fmt.Errorf("encode full jpeg: %w", err)
	}
	fullBytes := fullBuf.Bytes()

	thumbImg := resizeToWidth(fullImg, ThumbMaxWidth)
	var thumbBuf bytes.Buffer
	if err := jpeg.Encode(&thumbBuf, thumbImg, &jpeg.Options{Quality: 78}); err != nil {
		return nil, fmt.Errorf("encode thumbnail jpeg: %w", err)
	}

	sum := sha256.Sum256(fullBytes)
	bounds := fullImg.Bounds()
	return &ProcessedImage{
		FullBytes:  fullBytes,
		ThumbBytes: thumbBuf.Bytes(),
		MimeType:   "image/jpeg",
		SHA256Hex:  hex.EncodeToString(sum[:]),
		SizeBytes:  int64(len(fullBytes)),
		Width:      bounds.Dx(),
		Height:     bounds.Dy(),
		EXIF:       exifMeta,
	}, nil
}

func resizeToFit(src image.Image, maxW, maxH int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= maxW && h <= maxH {
		return src
	}
	scale := math.Min(float64(maxW)/float64(w), float64(maxH)/float64(h))
	newW := max(1, int(math.Round(float64(w)*scale)))
	newH := max(1, int(math.Round(float64(h)*scale)))
	dst := image.NewRGBA(image.Rect(0, 0, newW, newH))
	draw.BiLinear.Scale(dst, dst.Bounds(), src, b, draw.Over, nil)
	return dst
}

func resizeToWidth(src image.Image, maxW int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= maxW {
		return src
	}
	scale := float64(maxW) / float64(w)
	newH := max(1, int(math.Round(float64(h)*scale)))
	dst := image.NewRGBA(image.Rect(0, 0, maxW, newH))
	draw.BiLinear.Scale(dst, dst.Bounds(), src, b, draw.Over, nil)
	return dst
}

func applyOrientation(src image.Image, orientation int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	switch orientation {
	case 2: // Flip horizontal
		dst := image.NewRGBA(image.Rect(0, 0, w, h))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(w-1-x, y, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	case 3: // Rotate 180
		dst := image.NewRGBA(image.Rect(0, 0, w, h))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(w-1-x, h-1-y, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	case 4: // Flip vertical
		dst := image.NewRGBA(image.Rect(0, 0, w, h))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(x, h-1-y, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	case 5: // Transpose
		dst := image.NewRGBA(image.Rect(0, 0, h, w))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(y, x, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	case 6: // Rotate 90 CW
		dst := image.NewRGBA(image.Rect(0, 0, h, w))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(h-1-y, x, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	case 7: // Transverse
		dst := image.NewRGBA(image.Rect(0, 0, h, w))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(h-1-y, w-1-x, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	case 8: // Rotate 270 CW
		dst := image.NewRGBA(image.Rect(0, 0, h, w))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				dst.Set(y, w-1-x, src.At(b.Min.X+x, b.Min.Y+y))
			}
		}
		return dst
	default:
		return src
	}
}

// extractJPEGEXIF scans JPEG segments for APP1 "Exif\x00\x00" and extracts Orientation,
// DateTimeOriginal, and GPS coordinates without external libraries. Best-effort & panic-safe.
func extractJPEGEXIF(data []byte) EXIFMetadata {
	meta := EXIFMetadata{Orientation: 1}
	if len(data) < 12 || data[0] != 0xFF || data[1] != 0xD8 {
		return meta
	}

	pos := 2
	for pos+4 <= len(data) {
		if data[pos] != 0xFF {
			break
		}
		marker := data[pos+1]
		pos += 2
		// SOS (start of scan) or EOI: stop scanning headers
		if marker == 0xDA || marker == 0xD9 {
			break
		}
		if marker == 0x00 || (marker >= 0xD0 && marker <= 0xD7) || marker == 0x01 {
			continue
		}
		if pos+2 > len(data) {
			break
		}
		segLen := int(binary.BigEndian.Uint16(data[pos : pos+2]))
		if segLen < 2 || pos+segLen > len(data) {
			break
		}
		payload := data[pos+2 : pos+segLen]
		if marker == 0xE1 && len(payload) > 14 && bytes.Equal(payload[:6], []byte("Exif\x00\x00")) {
			parseTIFF(payload[6:], &meta)
			break
		}
		pos += segLen
	}
	return meta
}

func parseTIFF(tiff []byte, meta *EXIFMetadata) {
	if len(tiff) < 8 {
		return
	}
	var bo binary.ByteOrder
	switch {
	case tiff[0] == 'I' && tiff[1] == 'I':
		bo = binary.LittleEndian
	case tiff[0] == 'M' && tiff[1] == 'M':
		bo = binary.BigEndian
	default:
		return
	}
	if bo.Uint16(tiff[2:4]) != 42 {
		return
	}
	ifd0Off := int(bo.Uint32(tiff[4:8]))
	var exifIFDOff, gpsIFDOff int

	walkIFD(tiff, bo, ifd0Off, func(tag, typ uint16, count uint32, valBytes []byte, valOff int) {
		switch tag {
		case 0x0112: // Orientation
			if typ == 3 && count >= 1 {
				o := int(bo.Uint16(valBytes[:2]))
				if o >= 1 && o <= 8 {
					meta.Orientation = o
				}
			}
		case 0x0132: // DateTime fallback
			if meta.CapturedAt == nil {
				if ts := readEXIFDateTime(tiff, typ, count, valBytes, valOff); ts != nil {
					meta.CapturedAt = ts
				}
			}
		case 0x8769: // ExifIFDPointer
			if typ == 4 {
				exifIFDOff = int(bo.Uint32(valBytes))
			}
		case 0x8825: // GPSInfoIFDPointer
			if typ == 4 {
				gpsIFDOff = int(bo.Uint32(valBytes))
			}
		}
	})

	if exifIFDOff > 0 {
		walkIFD(tiff, bo, exifIFDOff, func(tag, typ uint16, count uint32, valBytes []byte, valOff int) {
			if tag == 0x9003 { // DateTimeOriginal
				if ts := readEXIFDateTime(tiff, typ, count, valBytes, valOff); ts != nil {
					meta.CapturedAt = ts
				}
			}
		})
	}

	if gpsIFDOff > 0 {
		var latRef, lngRef string
		var latDMS, lngDMS []float64
		walkIFD(tiff, bo, gpsIFDOff, func(tag, typ uint16, count uint32, valBytes []byte, valOff int) {
			switch tag {
			case 0x0001: // GPSLatitudeRef
				latRef = strings.ToUpper(strings.TrimRight(readEXIFASCII(tiff, typ, count, valBytes, valOff), "\x00 "))
			case 0x0002: // GPSLatitude (3 RATIONALs)
				latDMS = readEXIFRationals(tiff, bo, typ, count, valOff)
			case 0x0003: // GPSLongitudeRef
				lngRef = strings.ToUpper(strings.TrimRight(readEXIFASCII(tiff, typ, count, valBytes, valOff), "\x00 "))
			case 0x0004: // GPSLongitude (3 RATIONALs)
				lngDMS = readEXIFRationals(tiff, bo, typ, count, valOff)
			}
		})
		if len(latDMS) == 3 && len(lngDMS) == 3 {
			lat := latDMS[0] + latDMS[1]/60.0 + latDMS[2]/3600.0
			lng := lngDMS[0] + lngDMS[1]/60.0 + lngDMS[2]/3600.0
			if latRef == "S" {
				lat = -lat
			}
			if lngRef == "W" {
				lng = -lng
			}
			if !math.IsNaN(lat) && !math.IsNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 {
				meta.GPSLat = &lat
				meta.GPSLng = &lng
			}
		}
	}
}

func walkIFD(tiff []byte, bo binary.ByteOrder, offset int, fn func(tag, typ uint16, count uint32, valBytes []byte, valOff int)) {
	if offset < 0 || offset+2 > len(tiff) {
		return
	}
	numEntries := int(bo.Uint16(tiff[offset : offset+2]))
	base := offset + 2
	for i := 0; i < numEntries; i++ {
		eOff := base + i*12
		if eOff+12 > len(tiff) {
			break
		}
		tag := bo.Uint16(tiff[eOff : eOff+2])
		typ := bo.Uint16(tiff[eOff+2 : eOff+4])
		count := bo.Uint32(tiff[eOff+4 : eOff+8])
		valBytes := tiff[eOff+8 : eOff+12]
		valOff := int(bo.Uint32(valBytes))
		fn(tag, typ, count, valBytes, valOff)
	}
}

func readEXIFASCII(tiff []byte, typ uint16, count uint32, valBytes []byte, valOff int) string {
	if typ != 2 || count == 0 || count > 128 {
		return ""
	}
	if count <= 4 {
		return string(valBytes[:count])
	}
	if valOff < 0 || valOff+int(count) > len(tiff) {
		return ""
	}
	return string(tiff[valOff : valOff+int(count)])
}

func readEXIFDateTime(tiff []byte, typ uint16, count uint32, valBytes []byte, valOff int) *time.Time {
	raw := strings.TrimRight(readEXIFASCII(tiff, typ, count, valBytes, valOff), "\x00 ")
	if raw == "" {
		return nil
	}
	ts, err := time.Parse("2006:01:02 15:04:05", raw)
	if err != nil {
		return nil
	}
	utc := ts.UTC()
	return &utc
}

func readEXIFRationals(tiff []byte, bo binary.ByteOrder, typ uint16, count uint32, valOff int) []float64 {
	if typ != 5 || count != 3 {
		return nil
	}
	if valOff < 0 || valOff+24 > len(tiff) {
		return nil
	}
	out := make([]float64, 3)
	for i := 0; i < 3; i++ {
		num := bo.Uint32(tiff[valOff+i*8 : valOff+i*8+4])
		den := bo.Uint32(tiff[valOff+i*8+4 : valOff+i*8+8])
		if den == 0 {
			return nil
		}
		out[i] = float64(num) / float64(den)
	}
	return out
}
