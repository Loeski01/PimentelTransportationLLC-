import SwiftUI
@preconcurrency import CoreLocation
import UIKit

@main struct DriverGPSApp: App {
    @StateObject private var model = DriverGPSModel()
    var body: some Scene { WindowGroup { DriverGPSView(model: model) } }
}

@MainActor final class DriverGPSModel: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var driverID = ""
    @Published var pin = ""
    @Published var signedIn = false
    @Published var trips: [DriverTrip] = []
    @Published var selected: String? = nil
    @Published var optedIn = false
    @Published private(set) var sharing = false
    @Published private(set) var message = "Prototipo: la conexión de producción está desactivada."
    private let api = DispatchClient()
    private let locationManager = CLLocationManager()
    private var token: String?
    private var creating = false
    private var establishing = false
    private var generation = 0
    private var lastSent = Date.distantPast
    private var lastAcknowledged = Date.distantPast
    private var activeSince = Date.distantPast
    private var inFlight = false
    private var watchdog: Timer?
    var buildEnabled: Bool { api.enabledBuild }

    override init() {
        super.init()
        locationManager.delegate = self
        locationManager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        locationManager.activityType = .automotiveNavigation
        locationManager.distanceFilter = kCLDistanceFilterNone
        locationManager.pausesLocationUpdatesAutomatically = true
        // Do not enable background mode until the user has opted in and server agreed.
    }

    func login() async {
        guard buildEnabled, let id = Int(driverID), id > 0, pin.count == 4 else {
            message = "Acceso no disponible o datos incompletos."; return
        }
        let enteredPin = pin
        pin = ""
        do {
            try await api.login(id: id, pin: enteredPin)
            signedIn = true
            await refresh()
        } catch { message = "No se pudo iniciar sesión."; signedIn = false }
    }
    func refresh() async {
        do {
            let list = try await api.trips().filter { $0.eligible }
            trips = list
            if let id = selected, !list.contains(where: { $0.id == id }) { await stop("Viaje terminado o no activo."); selected = nil }
            if selected == nil && list.count == 1 { selected = list.first?.id }
            if !sharing && !creating { message = list.isEmpty ? "No tienes un viaje en camino o iniciado. Usa despacho primero." : "Selecciona tu viaje activo." }
        } catch {
            await stop("No se pudo validar el viaje. GPS detenido.")
        }
    }
    func select(_ trip: String) {
        guard !sharing && !creating else { return }
        selected = trip
        optedIn = false
    }
    func begin() {
        guard UIApplication.shared.applicationState == .active, signedIn, buildEnabled, optedIn,
              !sharing, !creating, let id = selected, trips.contains(where: { $0.id == id }) else { return }
        switch locationManager.authorizationStatus {
        case .notDetermined:
            creating = true
            message = "Autoriza ubicación mientras usas la app."
            locationManager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            creating = true
            Task { await establish(id) }
        case .restricted, .denied:
            optedIn = false
            message = "Permiso denegado. No se comparte ubicación."
        @unknown default:
            message = "Permiso no disponible."; optedIn = false
        }
    }
    private func establish(_ trip: String) async {
        guard !establishing else { return }
        establishing = true
        let gen = generation
        defer { if gen == generation { establishing = false } }
        do {
            let s = try await api.start(trip: trip)
            guard gen == generation, creating, optedIn, selected == trip,
                  UIApplication.shared.applicationState == .active else {
                await api.stop(token: s.token); if gen == generation { creating = false }; return
            }
            token = s.token
            creating = false
            sharing = true
            activeSince = Date()
            lastAcknowledged = Date()
            lastSent = Date.distantPast
            locationManager.allowsBackgroundLocationUpdates = true
            locationManager.showsBackgroundLocationIndicator = true
            locationManager.startUpdatingLocation()
            message = "Compartiendo GPS en este viaje. Puedes detenerlo en cualquier momento."
            watchdog?.invalidate()
            watchdog = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    guard let self = self, self.sharing else { return }
                    if Date().timeIntervalSince(self.lastAcknowledged) >= 90 || Date().timeIntervalSince(self.activeSince) >= 28_800 {
                        await self.stop("Sin confirmación reciente del servidor. GPS detenido.")
                    }
                }
            }
        } catch {
            guard gen == generation else { return }
            creating = false
            optedIn = false
            message = "El servidor no habilitó GPS nativo para este viaje."
        }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            if creating, let id = selected, UIApplication.shared.applicationState == .active {
                Task { await establish(id) }
            }
        case .denied, .restricted:
            Task { await stop("Permiso revocado o denegado. GPS detenido.") }
        default: break
        }
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard sharing, let token = token else { return }
        if Date().timeIntervalSince(lastAcknowledged) >= 90 || Date().timeIntervalSince(activeSince) >= 28_800 {
            Task { await stop("La sesión GPS venció. GPS detenido.") }; return
        }
        guard !inFlight, Date().timeIntervalSince(lastSent) >= 20, let p = locations.last,
              p.horizontalAccuracy >= 0, p.horizontalAccuracy <= 10_000,
              abs(Date().timeIntervalSince(p.timestamp)) < 20 else { return }
        let gen = generation
        inFlight = true
        lastSent = Date()
        Task {
            do {
                try await api.position(token: token, lat: p.coordinate.latitude, lon: p.coordinate.longitude,
                                       accuracy: p.horizontalAccuracy, observedAt: p.timestamp)
                if gen == generation && sharing { lastAcknowledged = Date(); message = "Último reporte confirmado: \(Date().formatted(date: .omitted, time: .shortened))" }
            } catch let err as APIFailure {
                if gen == generation && [401,403,409].contains(err.code) { await stop("Viaje o sesión inactivos. GPS detenido.") }
                else if gen == generation { message = "Sin reporte confirmado. No se guardan posiciones." }
            } catch {
                if gen == generation { message = "Sin conexión. No se guardan posiciones." }
            }
            if gen == generation { inFlight = false }
        }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { Task { await stop("Permiso revocado. GPS detenido.") } }
    }
    func stop(_ reason: String = "GPS desactivado.") async {
        generation += 1
        creating = false
        establishing = false
        sharing = false
        optedIn = false
        inFlight = false
        watchdog?.invalidate(); watchdog = nil
        locationManager.stopUpdatingLocation()
        locationManager.allowsBackgroundLocationUpdates = false
        locationManager.showsBackgroundLocationIndicator = false
        let old = token
        token = nil
        message = reason
        if let old = old { await api.stop(token: old) }
    }
    func logout() async {
        await stop()
        signedIn = false; trips = []; selected = nil; pin = ""; driverID = ""
        await api.logout()
    }
}

struct DriverGPSView: View {
    @ObservedObject var model: DriverGPSModel
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("PIMENTEL").font(.largeTitle.bold()).foregroundStyle(.yellow)
                    Text("TRANSPORTATION LLC").font(.caption.weight(.semibold)).foregroundStyle(.yellow)
                    Text("GPS de conductores").font(.title2.bold())
                    Text(model.message).accessibilityIdentifier("gpsStatus")
                    if !model.buildEnabled { Label("Versión de desarrollo. No transmite ubicaciones reales.", systemImage: "lock.shield").foregroundStyle(.yellow) }
                    if !model.signedIn {
                        TextField("ID de conductor", text: $model.driverID).keyboardType(.numberPad)
                        SecureField("PIN de conductor", text: $model.pin).keyboardType(.numberPad)
                        Button("Entrar") { Task { await model.login() } }.buttonStyle(.borderedProminent).disabled(!model.buildEnabled)
                    } else {
                        Button("Actualizar viajes activos") { Task { await model.refresh() } }.buttonStyle(.bordered)
                        ForEach(model.trips) { trip in
                            Button("Viaje #\(trip.id)") { model.select(trip.id) }
                                .buttonStyle(.bordered).disabled(model.sharing)
                        }
                        if let id = model.selected {
                            Text("Viaje #\(id)").font(.headline)
                            Toggle("Acepto compartir mi ubicación durante este viaje, incluso al bloquear el iPhone o usar otra app. Puedo detenerla cuando quiera.", isOn: $model.optedIn).disabled(model.sharing)
                            Button("Compartir ubicación") { model.begin() }.buttonStyle(.borderedProminent).disabled(!model.optedIn || model.sharing)
                            Button("Dejar de compartir") { Task { await model.stop() } }.buttonStyle(.borderedProminent).tint(.red)
                        }
                        Button("Cerrar sesión") { Task { await model.logout() } }.buttonStyle(.bordered)
                    }
                    Text("No manipules el teléfono mientras conduces. Si pierdes conexión, la última posición aparecerá como no actualizada.").font(.footnote)
                }.padding(24).frame(maxWidth: 540)
            }.navigationTitle("Conductores").preferredColorScheme(.dark)
        }
    }
}
