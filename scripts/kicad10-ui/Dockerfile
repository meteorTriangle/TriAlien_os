# 開發機專用：在官方 KiCad 映像上加裝 Xvfb 與 AT-SPI，用來記錄 KiCad 的實際介面（web/packages/kicad-ui/kicad10/）。不散佈、不用於部署。
FROM kicad/kicad:10.0.8
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xdotool imagemagick x11-utils openbox at-spi2-core python3-pyatspi gir1.2-atspi-2.0 dbus-x11 \
    && rm -rf /var/lib/apt/lists/*
USER kicad
