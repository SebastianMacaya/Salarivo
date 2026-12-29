# Local development and CI only. Keep the server release unchanged and verify
# each official archive against its published .sha256sum before use.
FROM scratch AS release-amd64
ADD --checksum=sha256:668d3fa0334da86a481da79cc88740f751bf60d8cf15ff988f4bceafa22ca4b0 --chmod=0755 https://github.com/minio/minio/releases/download/RELEASE.2025-06-13T11-33-47Z/minio.linux-amd64.RELEASE.2025-06-13T11-33-47Z /minio

FROM scratch AS release-arm64
ADD --checksum=sha256:61262e156433fd1d353accc8bc008bd236efb023bd878f13df2fdb285c0e026f --chmod=0755 https://github.com/minio/minio/releases/download/RELEASE.2025-06-13T11-33-47Z/minio.linux-arm64.RELEASE.2025-06-13T11-33-47Z /minio

FROM release-${TARGETARCH} AS release

FROM alpine:3.23
COPY --from=release /minio /usr/bin/minio
ENTRYPOINT ["/usr/bin/minio"]
