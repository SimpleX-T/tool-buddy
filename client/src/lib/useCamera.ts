import { useCallback, useEffect, useRef, useState } from 'react';

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
      setDevices(cams);
      setSelectedDeviceId((prev) => prev || cams[0]?.deviceId || '');
    } catch {
      // ignore enumeration errors prior to permission
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsStreaming(false);
  }, []);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera API unavailable in this browser context. Use HTTPS or localhost, or upload a photo.');
        return false;
      }
      stopCamera();
      try {
        const targetId = deviceIdOverride ?? selectedDeviceId;
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: targetId
            ? { deviceId: { exact: targetId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setIsStreaming(true);
        await refreshDevices();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to access camera';
        setError(msg);
        setIsStreaming(false);
        return false;
      }
    },
    [refreshDevices, selectedDeviceId, stopCamera]
  );

  useEffect(() => {
    refreshDevices();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [refreshDevices]);

  return {
    videoRef,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    isStreaming,
    error,
    startCamera,
    stopCamera,
    refreshDevices,
  };
}
