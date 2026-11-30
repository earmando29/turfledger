package version

// Value is injected at release build time via -ldflags
// "-X github.com/peanutdevs/turfledger/api/internal/version.Value=vX.Y.Z".
var Value = "v1.0.2"
