#region Using directives
using System;
using System.Runtime.InteropServices;
using FTOptix.NetLogic;
using FTOptix.UI;
using UAManagedCore;
#endregion

/// <summary>
/// Centra la ventana en el area util de la pantalla principal (sin la barra de tareas).
/// Debe ser hijo directo de MainWindow.
/// </summary>
public class CentrarVentana : BaseNetLogic
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Rectangulo
    {
        public int Izquierda, Arriba, Derecha, Abajo;
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    private static extern uint GetDpiForSystem();

    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    private static extern bool SystemParametersInfo(uint accion, uint parametro, out Rectangulo area, uint opciones);

    private const uint SPI_GETWORKAREA = 0x0030;
    private const int SM_CYCAPTION = 4, SM_CYSIZEFRAME = 33, SM_CXPADDEDBORDER = 92;

    public override void Start()
    {
        var ventana = Owner as Window;
        if (ventana == null || !OperatingSystem.IsWindows() ||
            !SystemParametersInfo(SPI_GETWORKAREA, 0, out Rectangulo area, 0))
            return;

        // Windows entrega pixeles reales; Optix usa pixeles sin escala (125 %, 150 %...)
        float escala = GetDpiForSystem() / 96f;
        float ancho = (area.Derecha - area.Izquierda) / escala;
        float alto = (area.Abajo - area.Arriba) / escala;
        float barraTitulo = (GetSystemMetrics(SM_CYCAPTION) + GetSystemMetrics(SM_CYSIZEFRAME) + GetSystemMetrics(SM_CXPADDEDBORDER)) / escala;

        // Si no cabe, se alinea arriba para que la barra de titulo siempre sea visible
        ventana.X = area.Izquierda / escala + Math.Max(0, (ancho - ventana.Width) / 2);
        ventana.Y = area.Arriba / escala + Math.Max(0, (alto - ventana.Height - barraTitulo) / 2);
    }
}
