import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCcw, Home } from 'lucide-react';
import {
  isChunkLoadError,
  triggerHardAppRecovery,
  hardReloadClearCaches
} from '../utils/lazyWithRetry';
import { recordFrontendDiagnostic } from '../utils/diagnosticLogger';

interface ErrorBoundaryProps {
  children?: ReactNode;
  resetKey?: string | number;
  onResetToDashboard?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  isAutoRecovering: boolean;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    errorInfo: null,
    isAutoRecovering: false
  };

  constructor(props: ErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({
        hasError: false,
        error: null,
        errorInfo: null,
        isAutoRecovering: false
      });
    }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Critical Application Error:", error, errorInfo);
    const chunkErr = isChunkLoadError(error);
    recordFrontendDiagnostic(
      'error',
      chunkErr ? 'chunk_error' : 'react_error_boundary',
      error?.message || 'React ErrorBoundary caught crash',
      {
        componentStack: errorInfo?.componentStack?.slice(0, 800),
      },
      { stack: error?.stack, reportToServer: true }
    );
    if (chunkErr) {
      const triggered = triggerHardAppRecovery('ErrorBoundary');
      this.setState({ errorInfo, isAutoRecovering: triggered });
      return;
    }
    this.setState({ errorInfo, isAutoRecovering: false });
  }

  handleHardReload = () => {
    hardReloadClearCaches(true);
  };

  handleGoDashboard = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      isAutoRecovering: false
    });
    if (this.props.onResetToDashboard) {
      this.props.onResetToDashboard();
    } else {
      hardReloadClearCaches(false);
    }
  };

  render() {
    if (this.state.hasError) {
      const chunkErr = isChunkLoadError(this.state.error);
      const containerClass = this.props.onResetToDashboard
        ? "flex flex-col items-center justify-center flex-1 min-h-[65vh] w-full bg-gray-50/70 dark:bg-gray-900/40 text-gray-800 dark:text-gray-200 p-4 sm:p-6 text-center"
        : "flex flex-col items-center justify-center min-h-screen bg-gray-50 dark:bg-gray-900/40 text-gray-800 dark:text-gray-200 p-4 sm:p-6 text-center";

      return (
        <div className={containerClass} dir="rtl">
          <div className="glass-panel bg-white dark:bg-gray-900 p-6 sm:p-8 rounded-2xl shadow-2xl border border-red-100 dark:border-red-900/40 max-w-md w-full animate-fade-in">
            <div className="bg-red-100 dark:bg-red-900/30 w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center mx-auto mb-5">
              <AlertTriangle className="text-red-600 dark:text-red-400" size={36} />
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-gray-800 dark:text-gray-100 mb-2">
              {chunkErr ? 'بروزرسانی نسخه جدید سامانه' : 'خطای سیستمی'}
            </h1>
            <p className="text-gray-500 dark:text-gray-400 text-xs sm:text-sm mb-5 leading-relaxed">
              {this.state.isAutoRecovering ? (
                <>
                  در حال پاکسازی کش و دریافت خودکار فایل‌های جدید...
                  <br />
                  لطفاً چند لحظه صبر کنید.
                </>
              ) : chunkErr ? (
                <>
                  نسخه این بخش روی سرور بروزرسانی شده یا ارتباط شبکه هنگام دریافت فایل قطع شده است.
                  <br />
                  برای رفع کامل خطا، روی دکمه پاکسازی کش و بارگذاری مجدد کلیک کنید.
                </>
              ) : (
                <>
                  متاسفانه برنامه با یک خطای غیرمنتظره مواجه شد.
                  <br />
                  لطفاً صفحه را مجدداً بارگذاری کنید.
                </>
              )}
            </p>

            <div className="bg-gray-100 dark:bg-gray-800/60 text-gray-800 dark:text-gray-200 p-3.5 rounded-xl text-left dir-ltr mb-5 overflow-auto max-h-36 border border-gray-200/70 dark:border-white/10">
              <code className="text-[11px] sm:text-xs text-red-600 dark:text-red-400 font-mono break-all font-bold">
                {this.state.error?.message || 'Unknown Error'}
              </code>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={this.handleHardReload}
                className="w-full bg-blue-600 text-white py-3.5 px-4 rounded-xl font-bold hover:bg-blue-700 flex items-center justify-center gap-2 transition-all shadow-lg shadow-blue-600/20 active:scale-95 text-sm"
              >
                <RefreshCcw size={18} />
                <span>{chunkErr ? 'پاکسازی کش و بارگذاری مجدد' : 'تلاش مجدد (بارگذاری مجدد)'}</span>
              </button>

              {this.props.onResetToDashboard && (
                <button
                  type="button"
                  onClick={this.handleGoDashboard}
                  className="w-full bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 py-3 px-4 rounded-xl font-bold hover:bg-gray-200 dark:hover:bg-gray-700 flex items-center justify-center gap-2 transition-all active:scale-95 text-xs sm:text-sm"
                >
                  <Home size={16} />
                  <span>بازگشت به داشبورد</span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

