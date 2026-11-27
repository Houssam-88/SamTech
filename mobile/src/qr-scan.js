import {
    CapacitorBarcodeScanner,
    CapacitorBarcodeScannerCameraDirection,
    CapacitorBarcodeScannerTypeHint
} from '@capacitor/barcode-scanner';

window.scanSamtechServerQr = async () => {
    const result = await CapacitorBarcodeScanner.scanBarcode({
        hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
        cameraDirection: CapacitorBarcodeScannerCameraDirection.BACK,
        scanInstructions: 'وجّه الكاميرا نحو رمز QR الظاهر في صفحة إعدادات المالك.',
        scanButton: false,
        scanText: 'مسح رمز الاتصال'
    });
    return result.ScanResult;
};
