# Opens the watch page in a browser on a virtual screen and sends the picture to YouTube
FROM debian:trixie-slim
# The "non-free" Intel driver is needed to send video at a steady bit rate on older chips (the free one cannot)
RUN sed -i 's/^Components: main$/Components: main non-free/' /etc/apt/sources.list.d/debian.sources \
  && apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium xvfb xauth ffmpeg curl ca-certificates fonts-noto-cjk fonts-noto-core \
    libgl1-mesa-dri libegl1 intel-media-va-driver-non-free \
  && rm -rf /var/lib/apt/lists/*
# Takes the music from the browser to ffmpeg
RUN apt-get update && apt-get install -y --no-install-recommends pulseaudio && rm -rf /var/lib/apt/lists/*
# No "translate this page?" bubble in the video
RUN mkdir -p /etc/chromium/policies/managed && echo '{"TranslateEnabled":false}' > /etc/chromium/policies/managed/stream.json
RUN useradd --create-home streamer
COPY run.sh /usr/local/bin/run.sh
# Measures how heavy the stream is: docker exec <container> measure.sh (see README)
COPY measure.sh /usr/local/bin/measure.sh
RUN chmod 755 /usr/local/bin/measure.sh
COPY page-fix /opt/page-fix
USER streamer
CMD ["bash", "/usr/local/bin/run.sh"]
