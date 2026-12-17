import { useCallback, useEffect, useState } from "react";
import { type VaultClient } from "../../adapters/tauri/vaultClient";

export interface UseAssetUrlResult {
  srcUrl: string | null;
  loadError: boolean;
  markLoadError: () => void;
}

/**
 * Resolves a Document Bundle Asset into a browser-loadable URL via the VaultClient seam,
 * tracking cancellation across path/client changes and load failures.
 */
export function useAssetUrl(
  vaultClient: VaultClient,
  bundleRelPath: string,
  assetRelPath: string,
): UseAssetUrlResult {
  const [srcUrl, setSrcUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!bundleRelPath || !assetRelPath) {
      setSrcUrl(null);
      setLoadError(false);
      return;
    }
    let cancelled = false;
    setLoadError(false);

    void vaultClient
      .resolveAssetUrl(bundleRelPath, assetRelPath)
      .then((url) => {
        if (!cancelled) {
          setSrcUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [vaultClient, bundleRelPath, assetRelPath]);

  const markLoadError = useCallback(() => {
    setLoadError(true);
  }, []);

  return { srcUrl, loadError, markLoadError };
}
