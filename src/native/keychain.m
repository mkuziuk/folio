// Run inside the signed reader. A separate executable would have different
// Keychain permissions. Only the access decision crosses the Node-API boundary.
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#include <node_api.h>
#include <stdlib.h>

typedef struct {
    napi_async_work work;
    napi_deferred result;
    bool allowed;
} Check;

static bool canRead(void) {
    LAContext *context = [LAContext new];
    if (!context) return false;
    context.interactionNotAllowed = YES;
    NSDictionary *query = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: @"Rillo Safe Storage",
        // Electron 45 uses "<app> Key" outside the Mac App Store. If that
        // item is missing, Electron may create it or migrate a legacy item.
        // Leave those writes to an explicit unlock, never an automatic open.
        (__bridge id)kSecAttrAccount: @"Rillo Key",
        (__bridge id)kSecUseAuthenticationContext: context,
        // A metadata-only query succeeds even when the item would prompt.
        (__bridge id)kSecReturnData: @YES,
        (__bridge id)kSecMatchLimit: (__bridge id)kSecMatchLimitOne,
    };
    // Electron uses the file-based login keychain. Its older access dialogs
    // can ignore LAContext. Restrict interaction only for this one lookup.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    Boolean interactive = false;
    if (SecKeychainGetUserInteractionAllowed(&interactive) != errSecSuccess) return false;
    if (interactive && SecKeychainSetUserInteractionAllowed(false) != errSecSuccess) return false;
    CFTypeRef item = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &item);
    if (item) CFRelease(item);
    if (interactive && SecKeychainSetUserInteractionAllowed(true) != errSecSuccess) return false;
#pragma clang diagnostic pop
    return status == errSecSuccess;
}

static void checkAccess(napi_env env, void *data) {
    @autoreleasepool {
        ((Check *)data)->allowed = canRead();
    }
}

static void complete(napi_env env, napi_status status, void *data) {
    Check *check = data;
    napi_value value;
    napi_get_boolean(env, status == napi_ok && check->allowed, &value);
    napi_resolve_deferred(env, check->result, value);
    napi_delete_async_work(env, check->work);
    free(check);
}

static napi_value check(napi_env env, napi_callback_info info) {
    napi_value name, promise;
    Check *work = calloc(1, sizeof(Check));
    if (!work ||
        napi_create_string_utf8(env, "RilloKeychainAccess", NAPI_AUTO_LENGTH, &name) != napi_ok ||
        napi_create_promise(env, &work->result, &promise) != napi_ok ||
        napi_create_async_work(env, NULL, name, checkAccess, complete, work, &work->work) != napi_ok ||
        napi_queue_async_work(env, work->work) != napi_ok) {
        if (work && work->work) napi_delete_async_work(env, work->work);
        free(work);
        napi_throw_error(env, NULL, "Keychain access could not be checked.");
        return NULL;
    }
    return promise;
}

NAPI_MODULE_INIT() {
    napi_value fn;
    if (napi_create_function(env, "canReadQuietly", NAPI_AUTO_LENGTH, check, NULL, &fn) != napi_ok)
        return NULL;
    return fn;
}
