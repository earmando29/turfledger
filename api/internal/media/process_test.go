package media

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"math"
	"testing"
)

func TestProcessImagePNGAndThumbnail(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 1200, 800))
	for y := 0; y < 800; y++ {
		for x := 0; x < 1200; x++ {
			img.Set(x, y, color.RGBA{R: 34, G: 139, B: 34, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}

	res, err := ProcessImage(buf.Bytes())
	if err != nil {
		t.Fatalf("ProcessImage failed: %v", err)
	}
	if res.MimeType != "image/jpeg" {
		t.Fatalf("expected image/jpeg, got %s", res.MimeType)
	}
	if len(res.SHA256Hex) != 64 {
		t.Fatalf("expected 64-char sha256 hex, got %q", res.SHA256Hex)
	}
	if res.Width != 1200 || res.Height != 800 {
		t.Fatalf("unexpected dimensions %dx%d", res.Width, res.Height)
	}

	thumbCfg, _, err := image.DecodeConfig(bytes.NewReader(res.ThumbBytes))
	if err != nil {
		t.Fatalf("decode thumb: %v", err)
	}
	if thumbCfg.Width != ThumbMaxWidth {
		t.Fatalf("expected thumb width %d, got %d", ThumbMaxWidth, thumbCfg.Width)
	}
}

func TestProcessImageExtractsEXIFAndStripsOnReencode(t *testing.T) {
	// Build a minimal 600x400 JPEG and inject a valid APP1 EXIF segment with:
	// - Orientation = 6 (rotate 90 CW -> resulting image becomes 400x600!)
	// - DateTimeOriginal = "2026:07:15 14:30:00"
	// - GPS = 29.8745 N, 95.7146 W (Katy, TX)
	src := image.NewRGBA(image.Rect(0, 0, 600, 400))
	var baseBuf bytes.Buffer
	if err := jpeg.Encode(&baseBuf, src, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatalf("encode base jpeg: %v", err)
	}
	baseBytes := baseBuf.Bytes()

	tiff := buildTestEXIFTIFF()
	app1Payload := append([]byte("Exif\x00\x00"), tiff...)
	var withEXIF bytes.Buffer
	withEXIF.Write(baseBytes[:2]) // SOI 0xFFD8
	withEXIF.Write([]byte{0xFF, 0xE1})
	var segLen [2]byte
	binary.BigEndian.PutUint16(segLen[:], uint16(len(app1Payload)+2))
	withEXIF.Write(segLen[:])
	withEXIF.Write(app1Payload)
	withEXIF.Write(baseBytes[2:])

	res, err := ProcessImage(withEXIF.Bytes())
	if err != nil {
		t.Fatalf("ProcessImage with EXIF failed: %v", err)
	}

	if res.EXIF.Orientation != 6 {
		t.Fatalf("expected orientation 6, got %d", res.EXIF.Orientation)
	}
	if res.Width != 400 || res.Height != 600 {
		t.Fatalf("expected rotated dimensions 400x600, got %dx%d", res.Width, res.Height)
	}
	if res.EXIF.CapturedAt == nil || res.EXIF.CapturedAt.Format("2006-01-02 15:04:05") != "2026-07-15 14:30:00" {
		t.Fatalf("unexpected captured_at: %v", res.EXIF.CapturedAt)
	}
	if res.EXIF.GPSLat == nil || res.EXIF.GPSLng == nil {
		t.Fatalf("expected GPS coords to be extracted")
	}
	if math.Abs(*res.EXIF.GPSLat-29.8745) > 0.001 || math.Abs(*res.EXIF.GPSLng-(-95.7146)) > 0.001 {
		t.Fatalf("unexpected GPS coords: %f, %f", *res.EXIF.GPSLat, *res.EXIF.GPSLng)
	}

	// Verify privacy stripping: re-encoded JPEG MUST NOT contain EXIF metadata!
	stripped := extractJPEGEXIF(res.FullBytes)
	if stripped.CapturedAt != nil || stripped.GPSLat != nil || stripped.GPSLng != nil {
		t.Fatalf("expected EXIF metadata to be stripped from output JPEG, got %+v", stripped)
	}
}

func TestProcessImageRejectsGarbage(t *testing.T) {
	if _, err := ProcessImage([]byte("not an image at all")); err == nil {
		t.Fatal("expected error for invalid image bytes")
	}
}

func buildTestEXIFTIFF() []byte {
	// Little-endian TIFF layout:
	// 0..7:   Header ("II", 42, IFD0 offset = 8)
	// 8..49:  IFD0 (3 entries: Orientation, ExifIFD, GPSIFD) + nextIFD(0)
	// 50..67: ExifIFD (1 entry: DateTimeOriginal) + nextIFD(0)
	// 68..87: DateTimeOriginal string "2026:07:15 14:30:00\x00" (20 bytes)
	// 88..141: GPSIFD (4 entries: LatRef, Lat, LngRef, Lng) + nextIFD(0)
	// 142..165: Lat 3 rationals (24 bytes)
	// 166..189: Lng 3 rationals (24 bytes)
	buf := make([]byte, 200)
	bo := binary.LittleEndian

	buf[0], buf[1] = 'I', 'I'
	bo.PutUint16(buf[2:4], 42)
	bo.PutUint32(buf[4:8], 8)

	// IFD0 at 8: 3 entries
	bo.PutUint16(buf[8:10], 3)
	putEntry := func(off int, tag, typ uint16, count, val uint32) {
		bo.PutUint16(buf[off:off+2], tag)
		bo.PutUint16(buf[off+2:off+4], typ)
		bo.PutUint32(buf[off+4:off+8], count)
		bo.PutUint32(buf[off+8:off+12], val)
	}
	putEntry(10, 0x0112, 3, 1, 6)  // Orientation = 6
	putEntry(22, 0x8769, 4, 1, 50) // ExifIFD at 50
	putEntry(34, 0x8825, 4, 1, 88) // GPSIFD at 88

	// ExifIFD at 50: 1 entry
	bo.PutUint16(buf[50:52], 1)
	putEntry(52, 0x9003, 2, 20, 68) // DateTimeOriginal at 68
	copy(buf[68:88], "2026:07:15 14:30:00\x00")

	// GPSIFD at 88: 4 entries
	bo.PutUint16(buf[88:90], 4)
	putEntry(90, 0x0001, 2, 2, uint32('N'))   // LatRef = "N\0"
	putEntry(102, 0x0002, 5, 3, 142)          // Lat at 142
	putEntry(114, 0x0003, 2, 2, uint32('W'))  // LngRef = "W\0"
	putEntry(126, 0x0004, 5, 3, 166)          // Lng at 166

	putRat := func(off int, num, den uint32) {
		bo.PutUint32(buf[off:off+4], num)
		bo.PutUint32(buf[off+4:off+8], den)
	}
	// 29.8745 = 29 deg, 52 min, 28.2 sec
	putRat(142, 29, 1)
	putRat(150, 52, 1)
	putRat(158, 282, 10)
	// 95.7146 = 95 deg, 42 min, 52.56 sec
	putRat(166, 95, 1)
	putRat(174, 42, 1)
	putRat(182, 5256, 100)

	return buf
}
