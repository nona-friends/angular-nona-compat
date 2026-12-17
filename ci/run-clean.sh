#!/usr/bin/env bash
set -euxo pipefail
major=${1:?Supply the Angular major}
version=${2:?Supply the Angular version}
rootfs=$(mktemp -d)
# Run this on Ubuntu 24.04 x86-64 with debootstrap installed.
sudo debootstrap --arch=amd64 --variant=minbase noble "$rootfs" http://archive.ubuntu.com/ubuntu
sudo install -m 0755 -D "out/$major/probe" "$rootfs/probe/probe"
sudo install -m 0644 "out/$major/SHA256SUMS" "$rootfs/probe/SHA256SUMS"
sudo install -m 0644 ci/test-elf.sh "$rootfs/probe/test-elf.sh"
sudo unshare --net chroot "$rootfs" /bin/bash /probe/test-elf.sh "$version"
