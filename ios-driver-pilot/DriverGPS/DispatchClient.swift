import Foundation

struct DriverTrip: Decodable, Identifiable {
    let id: String
    let status: String
    let onMyWayAt: String?
    var eligible: Bool { status == "started" || (status == "accepted" && onMyWayAt != nil) }
    enum CodingKeys: String, CodingKey { case id, status, onMyWayAt = "on_my_way_at" }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let string = try? c.decode(String.self, forKey: .id) { id = string }
        else { id = String(try c.decode(Int.self, forKey: .id)) }
        status = try c.decode(String.self, forKey: .status)
        onMyWayAt = try c.decodeIfPresent(String.self, forKey: .onMyWayAt)
    }
}

struct GPSConfiguration: Decodable { let enabled: Bool; let consentVersion: String }
struct ShareSession: Decodable { let token: String }
struct APIFailure: Error { let code: Int }
private struct Empty: Decodable {}

/// A companion for the existing dispatch. The production gate ships OFF in the prototype.
/// No credentials or GPS payloads are written to disk or logs.
final class DispatchClient: NSObject, URLSessionTaskDelegate {
    static let nativeConsent = "driver-gps-ios-v1"
    private let origin = URL(string: "https://pimentel-dispatch-production.onrender.com")!
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 20
        config.httpShouldSetCookies = true
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()
    // No redirect may carry a login, cookie, or position to another origin.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    var enabledBuild: Bool { Bundle.main.object(forInfoDictionaryKey: "GPSProductionEnabled") as? Bool == true }

    private func send<T: Decodable>(_ path: String, body: [String: Any]? = nil) async throws -> T {
        guard enabledBuild, let url = URL(string: path, relativeTo: origin)?.absoluteURL,
              url.scheme == "https", url.host == origin.host else { throw APIFailure(code: 403) }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let body = body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIFailure(code: 502) }
        guard (200...299).contains(http.statusCode) else { throw APIFailure(code: http.statusCode) }
        if T.self == Empty.self { return Empty() as! T }
        return try JSONDecoder().decode(T.self, from: data)
    }
    func login(id: Int, pin: String) async throws {
        let _: Empty = try await send("/auth/login", body: ["role":"driver","driverId":id,"pin":pin])
    }
    func trips() async throws -> [DriverTrip] { try await send("/dispatch/driver/trips") }
    func configuration() async throws -> GPSConfiguration { try await send("/dispatch/driver/live-gps/config") }
    func start(trip: String) async throws -> ShareSession {
        // Native tracking must be enabled on the backend under native-specific consent.
        let c = try await configuration()
        guard c.enabled, c.consentVersion == Self.nativeConsent else { throw APIFailure(code: 403) }
        return try await send("/dispatch/driver/live-gps/start", body: ["tripId":trip,"consent":true,"consentVersion":Self.nativeConsent])
    }
    func position(token: String, lat: Double, lon: Double, accuracy: Double, observedAt: Date) async throws {
        let _: Empty = try await send("/dispatch/driver/live-gps/position", body:[
            "token":token,"latitude":lat,"longitude":lon,"accuracy":accuracy,"observedAt":observedAt.timeIntervalSince1970*1000
        ])
    }
    func stop(token: String) async { let _: Empty? = try? await send("/dispatch/driver/live-gps/stop", body:["token":token]) }
    func logout() async {
        let _: Empty? = try? await send("/auth/logout", body:[:])
        session.configuration.httpCookieStorage?.removeCookies(since: Date.distantPast)
    }
}
