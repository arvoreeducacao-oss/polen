export function macBundleInfo(productName) {
  return { CFBundleName: productName.normalize("NFD") };
}
