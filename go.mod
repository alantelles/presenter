module presenter

go 1.24.0

toolchain go1.24.9

require (
	github.com/gin-gonic/gin v1.10.1
	github.com/gorilla/websocket v1.5.3
)

require (
	github.com/bytedance/sonic v1.11.6 // indirect
	github.com/bytedance/sonic/loader v0.1.1 // indirect
	github.com/cloudwego/base64x v0.1.4 // indirect
	github.com/cloudwego/iasm v0.2.0 // indirect
	github.com/gabriel-vasile/mimetype v1.4.3 // indirect
	github.com/gin-contrib/sse v0.1.0 // indirect
	github.com/go-playground/locales v0.14.1 // indirect
	github.com/go-playground/universal-translator v0.18.1 // indirect
	github.com/go-playground/validator/v10 v10.20.0 // indirect
	github.com/goccy/go-json v0.10.2 // indirect
	github.com/json-iterator/go v1.1.12 // indirect
	github.com/klauspost/cpuid/v2 v2.2.7 // indirect
	github.com/leodido/go-urn v1.4.0 // indirect
	github.com/mattn/go-isatty v0.0.20 // indirect
	github.com/modern-go/concurrent v0.0.0-20180306012644-bacd9c7ef1dd // indirect
	github.com/modern-go/reflect2 v1.0.2 // indirect
	github.com/pelletier/go-toml/v2 v2.2.2 // indirect
	github.com/twitchyliquid64/golang-asm v0.15.1 // indirect
	github.com/ugorji/go/codec v1.2.12 // indirect
	golang.org/x/arch v0.8.0 // indirect
	golang.org/x/crypto v0.23.0 // indirect
	golang.org/x/image v0.32.0 // indirect
	golang.org/x/net v0.25.0 // indirect
	golang.org/x/sys v0.20.0 // indirect
	golang.org/x/text v0.30.0 // indirect
	google.golang.org/protobuf v1.34.1 // indirect
	gopkg.in/yaml.v3 v3.0.1 // indirect
	presenter/audios v0.0.0-00010101000000-000000000000
	presenter/bible v0.0.0-00010101000000-000000000000
	presenter/flags v0.0.0-00010101000000-000000000000
	presenter/fsutil v0.0.0-00010101000000-000000000000
	presenter/images v0.0.0-00010101000000-000000000000
	presenter/providers v0.0.0-00010101000000-000000000000
	presenter/storage v0.0.0-00010101000000-000000000000
	presenter/videos v0.0.0-00010101000000-000000000000
)

replace presenter/audios => ./audios

replace presenter/bible => ./bible

replace presenter/flags => ./flags

replace presenter/fsutil => ./fsutil

replace presenter/images => ./images

replace presenter/providers => ./providers

replace presenter/storage => ./storage

replace presenter/videos => ./videos
